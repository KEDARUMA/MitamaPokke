-- 取り込んだPDFの部分一致結果にも参照元のページ番号を付ける。
ALTER TABLE original_text ADD COLUMN document_page INTEGER;
