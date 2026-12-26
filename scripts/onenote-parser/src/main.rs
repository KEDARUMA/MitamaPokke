use base64::{Engine, engine::general_purpose::STANDARD};
use onenote_parser::Parser;
use onenote_parser::contents::{
    Content, EmbeddedFile, FileDataStatus, Image, OutlineElement, OutlineItem,
};
use onenote_parser::page::{Page, PageContent};
use serde::Serialize;
use std::error::Error;
use std::io::{self, BufWriter, Read, Write};
use time::format_description::well_known::Rfc3339;
use typed_path::TypedPath;

// 解析結果を一度に保持する範囲を制限する。
const MAX_ATTACHMENT_BYTES: u64 = 8 * 1024 * 1024;
const MAX_SECTION_ASSETS: u64 = 8 * 1024 * 1024;
const MAX_SECTION_TEXT: usize = 1024 * 1024;
const MAX_PAGES: usize = 500;
const MAX_NESTING: usize = 64;
type ParseResult<T> = Result<T, Box<dyn Error>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SectionOutput {
    title: String,
    warning_count: usize,
    pages: Vec<PageOutput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PageOutput {
    page_id: String,
    title: String,
    level: i32,
    created_at: Option<String>,
    updated_at: Option<String>,
    text: String,
    attachments: Vec<Attachment>,
    missing_attachments: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Attachment {
    file_name: String,
    data: String,
}

// ページ本文と添付を区別し、画像に含まれる認識済みの文字も保持する。
struct PageReader<'a> {
    output: PageOutput,
    asset_total: &'a mut u64,
    text_total: &'a mut usize,
}

impl PageReader<'_> {
    fn text(&mut self, text: &str) -> ParseResult<()> {
        if !text.trim().is_empty() {
            *self.text_total += text.len() + 1;
            if *self.text_total > MAX_SECTION_TEXT {
                return Err("OneNote section text limit exceeded".into());
            }
            self.output.text.push_str(text);
            self.output.text.push('\n');
        }
        Ok(())
    }

    fn attachment(&mut self, name: &str, size: u64, reader: impl Read) -> ParseResult<()> {
        if size > MAX_ATTACHMENT_BYTES || *self.asset_total + size > MAX_SECTION_ASSETS {
            return Err("OneNote section attachment limit exceeded".into());
        }
        let mut bytes = Vec::new();
        reader.take(size + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != size {
            return Err("Incomplete OneNote attachment".into());
        }
        *self.asset_total += size;
        self.output.attachments.push(Attachment {
            file_name: name.to_owned(),
            data: STANDARD.encode(bytes),
        });
        Ok(())
    }

    fn file(&mut self, file: &EmbeddedFile) -> ParseResult<()> {
        if file.data_status() == FileDataStatus::Available {
            self.attachment(file.filename(), file.size(), file.read())
        } else {
            self.output
                .missing_attachments
                .push(file.filename().to_owned());
            Ok(())
        }
    }

    fn image(&mut self, image: &Image) -> ParseResult<()> {
        if let Some(text) = image.text().or_else(|| image.alt_text()) {
            self.text(text)?;
        }
        let fallback = format!(
            "image-{}.{}",
            self.output.attachments.len() + self.output.missing_attachments.len() + 1,
            image.extension().unwrap_or("bin").trim_start_matches('.')
        );
        let name = image
            .image_filename()
            .filter(|name| !name.is_empty())
            .unwrap_or(&fallback);
        if let (Some(reader), Some(size)) = (image.read(), image.size()) {
            self.attachment(name, size, reader)
        } else if let Some(picture) = image
            .web_picture()
            .filter(|p| p.data_status() == FileDataStatus::Available)
        {
            self.attachment(name, picture.size(), picture.read())
        } else {
            self.output.missing_attachments.push(name.to_owned());
            Ok(())
        }
    }

    fn items(&mut self, items: &[OutlineItem], depth: usize) -> ParseResult<()> {
        if depth > MAX_NESTING {
            return Err("OneNote outline nesting limit exceeded".into());
        }
        for item in items {
            match item {
                OutlineItem::Group(group) => self.items(group.outlines(), depth + 1)?,
                OutlineItem::Element(element) => self.element(element, depth + 1)?,
            }
        }
        Ok(())
    }

    fn element(&mut self, element: &OutlineElement, depth: usize) -> ParseResult<()> {
        if depth > MAX_NESTING {
            return Err("OneNote outline nesting limit exceeded".into());
        }
        for content in element.contents() {
            match content {
                Content::RichText(text) => self.text(text.text())?,
                Content::Image(image) => self.image(image)?,
                Content::EmbeddedFile(file) => self.file(file)?,
                Content::Table(table) => {
                    for row in table.contents() {
                        for cell in row.contents() {
                            for entry in cell.contents() {
                                self.element(entry, depth + 1)?;
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        self.items(element.children(), depth + 1)
    }
}

// ページのタイトル、位置、日時と、読み取れた本文・添付を返す。
fn read_page(page: &Page, assets: &mut u64, text: &mut usize) -> ParseResult<PageOutput> {
    let mut reader = PageReader {
        output: PageOutput {
            page_id: page.link_target_id().to_owned(),
            title: page.title_text().unwrap_or("").to_owned(),
            level: page.level(),
            created_at: page.created_time().format(&Rfc3339).ok(),
            updated_at: page.updated_time().format(&Rfc3339).ok(),
            text: String::new(),
            attachments: Vec::new(),
            missing_attachments: Vec::new(),
        },
        asset_total: assets,
        text_total: text,
    };
    for content in page.contents() {
        match content {
            PageContent::Outline(outline) => reader.items(outline.items(), 0)?,
            PageContent::Image(image) => reader.image(image)?,
            PageContent::EmbeddedFile(file) => reader.file(file)?,
            _ => {}
        }
    }
    if let Some(ink) = page.ink_recognition() {
        reader.text(&ink.text())?;
    }
    Ok(reader.output)
}

// ワーカーが渡したセクションだけを読み取り、構造化JSONを標準出力に返す。
fn main() -> ParseResult<()> {
    let path = std::env::args()
        .nth(1)
        .ok_or("OneNote section path required")?;
    let section = Parser::new().parse_section(TypedPath::derive(&path))?;
    let mut asset_total = 0;
    let mut text_total = 0;
    let mut pages = Vec::new();
    for page in section
        .page_series()
        .iter()
        .flat_map(|series| series.pages())
    {
        if pages.len() >= MAX_PAGES {
            return Err("OneNote section page limit exceeded".into());
        }
        pages.push(read_page(page, &mut asset_total, &mut text_total)?);
    }
    let output = SectionOutput {
        title: section.display_name().to_owned(),
        warning_count: section.report().warnings().len(),
        pages,
    };
    let mut stdout = BufWriter::new(io::stdout().lock());
    serde_json::to_writer(&mut stdout, &output)?;
    stdout.flush()?;
    Ok(())
}
