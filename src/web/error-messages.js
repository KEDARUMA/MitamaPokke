// 既存のAPIと取り込み履歴が返す案内の訳文。
export const errorMessages = `
音声・動画の索引処理を予約できませんでした。|Could not queue audio or video indexing.|无法将音频或视频加入索引队列。|ऑडियो या वीडियो को इंडेक्सिंग कतार में नहीं जोड़ा जा सका।|No se pudo poner en cola la indexación de audio o vídeo.
原本の処理に失敗しました。|Could not process the original file.|无法处理原始文件。|मूल फ़ाइल प्रोसेस नहीं हो सकी।|No se pudo procesar el archivo original.
原本が見つかりません。|The original file was not found.|找不到原始文件。|मूल फ़ाइल नहीं मिली।|No se encontró el archivo original.
MITAMA POKKEに送る認証情報を確認してください。|Check the credentials for Send to MITAMA POKKE.|请检查“发送到 MITAMA POKKE”的凭据。|MITAMA POKKE पर भेजने की क्रेडेंशियल जाँचें।|Comprueba las credenciales de Enviar a MITAMA POKKE.
本文とラベルを確認してください。|Check the content and labels.|请检查正文和标签。|सामग्री और लेबल जाँचें।|Comprueba el contenido y las etiquetas.
メモ本文の形式を確認してください。|Check the note’s content format.|请检查笔记正文格式。|नोट की सामग्री का फ़ॉर्मैट जाँचें।|Comprueba el formato del contenido de la nota.
共有する文章は128 KiBまでです。|Shared text can be up to 128 KiB.|分享的文本最多 128 KiB。|शेयर किया गया टेक्स्ट अधिकतम 128 KiB का हो सकता है।|El texto compartido puede ocupar hasta 128 KiB.
メモ本文は128 KiBまでです。|The note body can be up to 128 KiB.|笔记正文最多 128 KiB。|नोट की सामग्री अधिकतम 128 KiB की हो सकती है।|El cuerpo de la nota puede ocupar hasta 128 KiB.
共有メモの添付を確認してください。|Check the shared note’s attachments.|请检查分享的笔记附件。|शेयर किए गए नोट के अटैचमेंट जाँचें।|Comprueba los adjuntos de la nota compartida.
共有した添付が見つかりません。|The shared attachment was not found.|找不到分享的附件。|शेयर किया गया अटैचमेंट नहीं मिला।|No se encontró el adjunto compartido.
共有メモの入力を読み取れませんでした。|Could not read the shared note.|无法读取分享的笔记。|शेयर किया गया नोट पढ़ा नहीं जा सका।|No se pudo leer la nota compartida.
共有内容の有効期限が切れています。共有メニューから開き直してください。|The share has expired. Reopen it from the share menu.|分享内容已过期。请从分享菜单重新打开。|शेयर की समय सीमा खत्म हो गई है। शेयर मेन्यू से फिर खोलें।|El contenido compartido ha caducado. Vuelve a abrirlo desde el menú Compartir.
共有メモを保存中です。しばらくしてから開き直してください。|The shared note is being saved. Wait a moment and reopen it.|正在保存分享的笔记。请稍候重新打开。|शेयर किया गया नोट सेव हो रहा है। थोड़ी देर बाद इसे फिर खोलें।|Se está guardando la nota compartida. Espera un momento y vuelve a abrirla.
共有メモの操作を確認してください。|Check the action for the shared note.|请检查分享笔记的操作。|शेयर किए गए नोट की कार्रवाई जाँचें।|Comprueba la acción para la nota compartida.
先に入力した内容で保存中です。しばらくしてから開き直してください。|The previous version is being saved. Wait a moment and reopen it.|正在保存先前输入的内容。请稍候重新打开。|पिछला वर्शन सेव हो रहा है। थोड़ी देर बाद इसे फिर खोलें।|Se está guardando la versión anterior. Espera un momento y vuelve a abrirla.
共有メモの状態が変わりました。もう一度保存してください。|The shared note changed. Save it again.|分享笔记的状态已更改，请重新保存。|शेयर किया गया नोट बदल गया। इसे फिर सेव करें।|La nota compartida cambió. Vuelve a guardarla.
共有メモはJSONで送信してください。|Send shared notes as JSON.|请以 JSON 格式发送分享的笔记。|शेयर किए गए नोट JSON में भेजें।|Envía las notas compartidas como JSON.
共有メモを読み取れませんでした。|Could not read the shared note.|无法读取分享的笔记。|शेयर किया गया नोट पढ़ा नहीं जा सका।|No se pudo leer la nota compartida.
共有するURLまたは文章を指定してください。|Provide a URL or text to share.|请提供要分享的链接或文本。|शेयर करने के लिए URL या टेक्स्ट दें।|Indica una URL o texto para compartir.
共有ファイル名をURLエンコードしてください。|URL-encode the shared file name.|请对分享文件的名称进行 URL 编码。|शेयर की गई फ़ाइल के नाम को URL-एन्कोड करें।|Codifica el nombre del archivo compartido como URL.
共有ファイル名または登録識別子を確認してください。|Check the shared file name or registration ID.|请检查分享文件名或登记标识符。|शेयर की गई फ़ाइल का नाम या रजिस्ट्रेशन आईडी जाँचें।|Comprueba el nombre del archivo compartido o el ID de registro.
共有ファイルに内容がありません。|The shared file is empty.|分享的文件为空。|शेयर की गई फ़ाइल खाली है।|El archivo compartido está vacío.
添付は1件から12件まで指定できます。|Provide between 1 and 12 attachments.|请选择 1 到 12 个附件。|1 से 12 अटैचमेंट दें।|Indica entre 1 y 12 archivos adjuntos.
共有メモの種類を確認してください。|Check the shared note type.|请检查分享的笔记类型。|शेयर किए गए नोट का प्रकार जाँचें।|Comprueba el tipo de nota compartida.
ラベル欄には文字列を指定してください。|Enter text in the labels field.|请在标签字段中输入文本。|लेबल फ़ील्ड में टेक्स्ट डालें।|Introduce texto en el campo de etiquetas.
メモ本文をフォームから送信してください。|Submit the note using the form.|请通过表单提交笔记正文。|नोट को फ़ॉर्म से भेजें।|Envía la nota con el formulario.
メモと添付の合計は24 MiBまでです。|The note and attachments can total up to 24 MiB.|笔记和附件合计最多 24 MiB。|नोट और अटैचमेंट मिलाकर अधिकतम 24 MiB हो सकते हैं।|La nota y sus adjuntos pueden ocupar hasta 24 MiB en total.
メモ本文と添付を読み取れませんでした。|Could not read the note content and attachments.|无法读取笔记正文和附件。|नोट की सामग्री और अटैचमेंट पढ़े नहीं जा सके।|No se pudo leer el contenido de la nota ni sus adjuntos.
添付は一度に12件までです。|You can add up to 12 attachments at a time.|每次最多可添加 12 个附件。|एक बार में अधिकतम 12 अटैचमेंट जोड़ सकते हैं।|Puedes añadir hasta 12 archivos adjuntos a la vez.
添付のアップロードが完了していません。|Attachment upload has not finished.|附件尚未上传完毕。|अटैचमेंट का अपलोड पूरा नहीं हुआ।|La carga del adjunto aún no ha terminado.
添付ファイル名を確認してください。|Check the attachment file name.|请检查附件文件名。|अटैचमेंट की फ़ाइल का नाम जाँचें।|Comprueba el nombre del archivo adjunto.
添付ファイルに内容がありません。|The attachment is empty.|附件为空。|अटैचमेंट खाली है।|El archivo adjunto está vacío.
添付1件の上限は8 MiBです。|Each attachment can be up to 8 MiB.|每个附件最多 8 MiB。|हर अटैचमेंट की सीमा 8 MiB है।|Cada adjunto puede ocupar hasta 8 MiB.
添付ファイル名が長すぎるか、重複しています。|Attachment names are too long or duplicated.|附件文件名过长或重复。|अटैचमेंट के नाम बहुत लंबे हैं या दोहराए गए हैं।|Los nombres de los adjuntos son demasiado largos o están duplicados.
同梱画像はPNG・JPEG・WebPに対応しています。|Included images must be PNG, JPEG, or WebP.|随附图片须为 PNG、JPEG 或 WebP。|शामिल इमेज PNG, JPEG या WebP में होनी चाहिए।|Las imágenes incluidas deben ser PNG, JPEG o WebP.
編集できる本文は128 KiBまでです。|Editable content can be up to 128 KiB.|可编辑正文最多 128 KiB。|एडिट की जाने वाली सामग्री अधिकतम 128 KiB हो सकती है।|El contenido editable puede ocupar hasta 128 KiB.
メモの形式と本文を指定してください。|Provide a note format and content.|请提供笔记格式和正文。|नोट का फ़ॉर्मैट और सामग्री दें।|Indica el formato y el contenido de la nota.
メモ本文は{limit} MiBまでです。|The note body can be up to {limit} MiB.|笔记正文最多 {limit} MiB。|नोट की सामग्री अधिकतम {limit} MiB की हो सकती है।|El cuerpo de la nota puede ocupar hasta {limit} MiB.
メモが見つかりません。|The note was not found.|找不到笔记。|नोट नहीं मिला।|No se encontró la nota.
この資料は本文を編集できません。|This item’s content cannot be edited.|无法编辑此资料的正文。|इस आइटम की सामग्री एडिट नहीं की जा सकती।|No se puede editar el contenido de este elemento.
編集内容を読み取れませんでした。|Could not read the edits.|无法读取编辑内容。|बदलाव पढ़े नहीं जा सके।|No se pudieron leer los cambios.
取り外す添付を確認してください。|Check which attachments to remove.|请检查要移除的附件。|हटाए जाने वाले अटैचमेंट जाँचें।|Comprueba qué adjuntos quieres quitar.
本文の形式と編集元を確認してください。|Check the content format and editing source.|请检查正文格式和编辑来源。|सामग्री का फ़ॉर्मैट और एडिट का स्रोत जाँचें।|Comprueba el formato del contenido y el origen de la edición.
変更前のラベルを確認してください。|Check the labels before the change.|请检查更改前的标签。|बदलाव से पहले वाले लेबल जाँचें।|Comprueba las etiquetas anteriores al cambio.
メモ本文はUTF-8で保存してください。|Save the note body as UTF-8.|请以 UTF-8 格式保存笔记正文。|नोट की सामग्री UTF-8 में सेव करें।|Guarda el cuerpo de la nota en UTF-8.
ZIPを読み取れません。破損、未対応の形式、または取り込み上限を確認してください。|Could not read the ZIP. Check for damage, unsupported formats, or import limits.|无法读取 ZIP。请检查文件是否损坏、格式是否受支持或是否超出导入限制。|ZIP पढ़ा नहीं जा सका। जाँचें कि फ़ाइल खराब तो नहीं है, उसका फ़ॉर्मैट समर्थित है और वह इंपोर्ट की सीमा में है।|No se pudo leer el ZIP. Comprueba si está dañado, si el formato es compatible y si cumple los límites de importación.
取り込み元のアプリを選んでください。|Choose the source app.|请选择来源应用。|स्रोत ऐप चुनें।|Elige la aplicación de origen.
エクスポートファイルを選択してアップロードしてください。|Choose and upload an export file.|请选择并上传导出文件。|एक एक्सपोर्ट फ़ाइल चुनकर अपलोड करें।|Elige un archivo de exportación y súbelo.
エクスポートファイルは256 MiBまで登録できます。|Export files can be up to 256 MiB.|导出文件最多 256 MiB。|एक्सपोर्ट फ़ाइलें अधिकतम 256 MiB की हो सकती हैं।|Los archivos de exportación pueden ocupar hasta 256 MiB.
エクスポートファイルの名前を読み取れません。|Could not read the export file’s name.|无法读取导出文件名。|एक्सपोर्ट फ़ाइल का नाम नहीं पढ़ा जा सका।|No se pudo leer el nombre del archivo de exportación.
{formats}形式のエクスポートファイルを選択してください。|Choose an export file in one of these formats: {formats}.|请选择以下格式的导出文件：{formats}。|इनमें से किसी फ़ॉर्मैट की एक्सपोर्ट फ़ाइल चुनें: {formats}।|Elige un archivo de exportación en uno de estos formatos: {formats}.
元ファイルの保存を完了できませんでした。取り込み履歴で保存状態を確認してください。|Could not finish saving the source file. Check its status in the import history.|未能完成原始文件的保存。请在导入历史中查看保存状态。|स्रोत फ़ाइल पूरी तरह सेव नहीं हुई। इंपोर्ट इतिहास में इसकी स्थिति देखें।|No se pudo terminar de guardar el archivo de origen. Comprueba su estado en el historial de importación.
ファイル名と容量を確認してください。|Check the file name and size.|请检查文件名和大小。|फ़ाइल का नाम और आकार जाँचें।|Comprueba el nombre y el tamaño del archivo.
ファイルの送信を開始できませんでした。|Could not start the upload.|无法开始上传文件。|फ़ाइल अपलोड शुरू नहीं हो सका।|No se pudo iniciar la carga del archivo.
索引化を完了できていません。保存済みの元ファイルから再開できます。|Indexing is incomplete. Resume from the saved source file.|索引尚未完成。可使用已保存的原始文件继续。|इंडेक्स पूरा नहीं हुआ। सेव की गई स्रोत फ़ाइल से फिर शुरू करें।|La indexación no ha terminado. Puedes reanudarla desde el archivo de origen guardado.
ZIPに対応する取り込み元を選んでください。|Choose an import source that supports ZIP.|请选择支持 ZIP 的导入来源。|ZIP स्वीकार करने वाला इंपोर्ट स्रोत चुनें।|Elige un origen de importación que admita ZIP.
この取り込みの形式は変更できません。|This import format cannot be changed.|无法更改此次导入的格式。|इस इंपोर्ट का फ़ॉर्मैट बदला नहीं जा सकता।|El formato de esta importación no se puede cambiar.
このZIPで確認できた形式から取り込み元を選んでください。|Choose one of the formats found in this ZIP.|请从此 ZIP 中检测到的格式中选择导入来源。|इस ZIP में मिले फ़ॉर्मैट में से एक चुनें।|Elige uno de los formatos detectados en este ZIP.
取り込みの状態が変わりました。履歴を開き直してください。|The import status changed. Reopen the history.|导入状态已更改。请重新打开历史记录。|इंपोर्ट की स्थिति बदल गई। इतिहास फिर खोलें।|El estado de la importación cambió. Vuelve a abrir el historial.
取り込み履歴が見つかりません。|The import history entry was not found.|找不到导入历史记录。|इंपोर्ट इतिहास में यह एंट्री नहीं मिली।|No se encontró la entrada en el historial de importación.
元ファイルがまだ保存されていません。アップロードの完了を確認してください。|The source file has not been saved. Check that the upload finished.|原始文件尚未保存。请确认上传是否完成。|स्रोत फ़ाइल अभी सेव नहीं हुई। जाँचें कि अपलोड पूरा हुआ या नहीं।|El archivo de origen aún no se ha guardado. Comprueba que la carga haya terminado.
取り込みの実行IDを確認してください。|Check the import job ID.|请检查导入任务 ID。|इंपोर्ट जॉब आईडी जाँचें।|Comprueba el ID de la tarea de importación.
取り込み対象のノートが見つかりません。|No notes were found to import.|找不到可导入的笔记。|इंपोर्ट करने के लिए कोई नोट नहीं मिला।|No se encontraron notas para importar.
処理が中断しました。保存済みの元ファイルから再開できます。|Processing was interrupted. Resume from the saved source file.|处理已中断。可从已保存的原始文件继续。|प्रोसेसिंग रुक गई। सेव की गई स्रोत फ़ाइल से फिर शुरू करें।|El procesamiento se interrumpió. Puedes reanudarlo desde el archivo de origen guardado.
取り込み用のキューが設定されていません。|The import queue is not configured.|未配置导入队列。|इंपोर्ट क्यू कॉन्फ़िगर नहीं है।|La cola de importación no está configurada.
元ファイルがまだ保存されていません。|The source file has not been saved.|原始文件尚未保存。|स्रोत फ़ाइल अभी सेव नहीं हुई।|El archivo de origen aún no se ha guardado.
インポートの送信先が見つかりません。|The import upload destination was not found.|找不到导入上传目的地。|इंपोर्ट अपलोड की मंज़िल नहीं मिली।|No se encontró el destino de carga de la importación.
アップロードの情報を読み取れませんでした。|Could not read the upload information.|无法读取上传信息。|अपलोड की जानकारी पढ़ी नहीं जा सकी।|No se pudo leer la información de carga.
アップロードが見つかりません。|The upload was not found.|找不到上传记录。|अपलोड नहीं मिला।|No se encontró la carga.
アップロードの分割番号を確認してください。|Check the upload part number.|请检查上传分片编号。|अपलोड के हिस्से का नंबर जाँचें।|Comprueba el número de parte de la carga.
分割データの容量が一致しません。|The upload part size does not match.|上传分片大小不匹配。|अपलोड के हिस्से का आकार मेल नहीं खाता।|El tamaño de la parte cargada no coincide.
アップロードの分割データを確認してください。|Check the parts of the upload.|请检查上传的分片数据。|अपलोड के हिस्से जाँचें।|Comprueba las partes de la carga.
保存済みファイルの情報を取得できませんでした。もう一度お試しください。|Could not retrieve the saved file information. Try again.|无法获取已保存文件的信息。请重试。|सेव की गई फ़ाइल की जानकारी नहीं मिली। फिर कोशिश करें।|No se pudo obtener la información del archivo guardado. Inténtalo de nuevo.
ラベル欄は16,384文字までです。|The labels field can contain up to 16,384 characters.|标签字段最多 16,384 个字符。|लेबल फ़ील्ड में अधिकतम 16,384 वर्ण हो सकते हैं।|El campo de etiquetas admite hasta 16.384 caracteres.
ラベルは1〜100文字で指定してください。|Labels must be 1–100 characters long.|标签长度须为 1 至 100 个字符。|लेबल 1 से 100 वर्ण के होने चाहिए।|Las etiquetas deben tener entre 1 y 100 caracteres.
ラベルは # を付け、空白で区切ってください。|Start each label with # and separate labels with spaces.|请为每个标签添加 #，并用空格分隔。|हर लेबल के शुरू में # लगाएँ और लेबल को स्पेस से अलग करें।|Empieza cada etiqueta con # y separa las etiquetas con espacios.
資料の内容を索引化できませんでした。|Could not index the item’s content.|无法为资料内容建立索引。|आइटम की सामग्री का इंडेक्स नहीं बन सका।|No se pudo indexar el contenido del elemento.
索引化の再開位置を確認してください。|Check where indexing should resume.|请检查索引的恢复位置。|इंडेक्स कहाँ से फिर शुरू हो, यह जाँचें।|Comprueba desde qué punto debe reanudarse la indexación.
索引化の再開位置を読み取れませんでした。|Could not read where indexing should resume.|无法读取索引的恢复位置。|इंडेक्स फिर शुरू करने की जगह पढ़ी नहीं जा सकी।|No se pudo leer el punto de reanudación de la indexación.
一覧の並べ替えや絞り込みの条件を確認してください。|Check the library sorting and filters.|请检查资料列表的排序和筛选条件。|लाइब्रेरी का क्रम और फ़िल्टर जाँचें।|Comprueba el orden y los filtros de la biblioteca.
資料が見つかりません。|The item was not found.|找不到资料。|आइटम नहीं मिला।|No se encontró el elemento.
削除対象の日時を確認してください。|Check the trash deletion cutoff.|请检查删除时间范围。|हटाने की समय-सीमा जाँचें।|Comprueba la fecha límite de eliminación.
ゴミ箱を空にする処理がすでに進行中です。|The trash is already being emptied.|回收站已在清空中。|ट्रैश पहले से खाली किया जा रहा है।|La papelera ya se está vaciando.
この原本を削除しています。削除が完了してから登録してください。|This file is being deleted. Try adding it again once deletion is complete.|此原件正在删除。请在删除完成后再添加。|यह फ़ाइल हटाई जा रही है। हटने के बाद इसे फिर जोड़ें।|Este archivo se está eliminando. Vuelve a añadirlo cuando termine la eliminación.
変更内容を読み取れませんでした。|Could not read the changes.|无法读取更改。|बदलाव पढ़े नहीं जा सके।|No se pudieron leer los cambios.
ピン留めの変更を一件ずつ指定してください。|Update one pinned item at a time.|请逐项更改置顶状态。|एक बार में एक आइटम की पिन स्थिति बदलें।|Cambia la fijación de un elemento cada vez.
ピン留めできるメモが見つかりません。|No note was found to pin.|找不到可置顶的笔记。|पिन करने के लिए नोट नहीं मिला।|No se encontró una nota que se pueda fijar.
ラベル、またはゴミ箱の変更を一件ずつ指定してください。|Change the labels or trash status one item at a time.|请逐项更改标签或回收站状态。|एक बार में एक आइटम के लेबल या ट्रैश की स्थिति बदलें।|Cambia las etiquetas o el estado de la papelera de un elemento cada vez.
ファイルを受信できませんでした。ファイルを選び直してください。|Could not receive the file. Choose it again.|无法接收文件。请重新选择。|फ़ाइल नहीं मिली। इसे फिर चुनें।|No se pudo recibir el archivo. Vuelve a elegirlo.
複数の書き出し形式が見つかりました。取り込む形式を選んでください。|Several export formats were detected. Choose which one to import.|检测到多种导出格式。请选择要导入的格式。|कई एक्सपोर्ट फ़ॉर्मैट मिले। इंपोर्ट के लिए एक चुनें।|Se detectaron varios formatos de exportación. Elige cuál quieres importar.
書き出し元を特定できませんでした。取り込む形式を選んでください。|Could not identify the export source. Choose the format to import.|无法识别导出来源。请选择要导入的格式。|एक्सपोर्ट का स्रोत पहचान में नहीं आया। इंपोर्ट के लिए फ़ॉर्मैट चुनें।|No se identificó el origen de la exportación. Elige el formato que quieres importar.
取り込みをキューに登録できませんでした。|Could not add the import to the queue.|无法将导入任务加入队列。|इंपोर्ट क्यू में जोड़ा नहीं जा सका।|No se pudo añadir la importación a la cola.
Cloudflareで取り込みの実行が繰り返し中断されました。|Cloudflare repeatedly interrupted the import.|Cloudflare 多次中断导入。|Cloudflare ने इंपोर्ट को कई बार बीच में रोक दिया।|Cloudflare interrumpió varias veces la importación.
添付の保存を確認できません。|Could not verify that the attachment was saved.|无法确认附件是否已保存。|अटैचमेंट सेव हुआ या नहीं, इसकी पुष्टि नहीं हो सकी।|No se pudo comprobar si se guardó el adjunto.
共有内容を端末に保存できませんでした。|Could not save the shared content on this device.|无法在此设备上保存分享的内容。|शेयर की गई सामग्री इस डिवाइस पर सेव नहीं हो सकी।|No se pudo guardar el contenido compartido en este dispositivo.
ファイルまたはリクエストが大きすぎます。|The file or request is too large.|文件或请求过大。|फ़ाइल या अनुरोध बहुत बड़ा है।|El archivo o la solicitud es demasiado grande.
添付ファイルの取得先を確認できません。|Could not verify the attachment source.|无法验证附件来源。|अटैचमेंट के स्रोत की पुष्टि नहीं हो सकी।|No se pudo verificar el origen del adjunto.
添付ファイルの取得に失敗しました。|Could not retrieve the attachment.|无法获取附件。|अटैचमेंट नहीं मिला।|No se pudo obtener el adjunto.
添付ファイルの原本を取得できませんでした。|Could not retrieve the original attachment.|无法获取附件原件。|मूल अटैचमेंट नहीं मिला।|No se pudo obtener el adjunto original.
添付ファイルの読み込みが途中で終了しました。|The attachment stopped loading before it was complete.|附件加载中途中断。|अटैचमेंट का लोड होना बीच में रुक गया।|La carga del adjunto se interrumpió antes de completarse.
このPoCでは原本を8 MiBまで登録できます。|This preview supports original files up to 8 MiB.|此概念验证版支持最多 8 MiB 的原件。|इस प्रीव्यू में मूल फ़ाइलें अधिकतम 8 MiB की हो सकती हैं।|Esta prueba admite archivos originales de hasta 8 MiB.
原本リンクの署名鍵が設定されていません。|The original file link signing key is missing.|未设置原件链接的签名密钥。|मूल फ़ाइल के लिंक की साइनिंग कुंजी नहीं मिली।|Falta la clave para firmar los enlaces al archivo original.
原本リンクが無効か期限切れです。|The original file link is invalid or expired.|原件链接无效或已过期。|मूल फ़ाइल का लिंक अमान्य है या उसकी समय सीमा खत्म हो गई है।|El enlace al archivo original no es válido o ha caducado.
この形式はブラウザー内で開けません。|This format cannot be opened in the browser.|浏览器无法打开此格式。|यह फ़ॉर्मैट ब्राउज़र में नहीं खुल सकता।|Este formato no se puede abrir en el navegador.
PDFを読み取れませんでした。|Could not read the PDF.|无法读取 PDF。|PDF पढ़ा नहीं जा सका।|No se pudo leer el PDF.
検索語は1〜120文字で指定してください。|Use a search query of 1–120 characters.|搜索词长度须为 1 至 120 个字符。|खोज के लिए 1 से 120 वर्ण डालें।|Usa una consulta de entre 1 y 120 caracteres.
検索語をJSONで指定してください。|Provide the query as JSON.|请以 JSON 格式提供搜索词。|खोज शब्द JSON में दें।|Indica la consulta en JSON.
検索方式を指定できません。|This search mode is unavailable.|此搜索方式不可用。|यह खोज मोड उपलब्ध नहीं है।|Este modo de búsqueda no está disponible.
正しい原本IDを指定してください。|Provide a valid original file ID.|请提供有效的原件 ID。|मूल फ़ाइल का मान्य आईडी दें।|Indica un ID válido del archivo original.
ファイル名をURLエンコードしてください。|URL-encode the file name.|请对文件名进行 URL 编码。|फ़ाइल के नाम को URL-एन्कोड करें।|Codifica el nombre del archivo como URL.
WEB_UPLOAD_LIMIT_MB には正のMB値または unlimited を指定してください。|Set WEB_UPLOAD_LIMIT_MB to a positive value in MB or unlimited.|请将 WEB_UPLOAD_LIMIT_MB 设置为正数 MB 值或 unlimited。|WEB_UPLOAD_LIMIT_MB को MB में धनात्मक संख्या या unlimited पर सेट करें।|Define WEB_UPLOAD_LIMIT_MB con un valor positivo en MB o unlimited.
`.trim().split("\n").map((line) => line.split("|"));
