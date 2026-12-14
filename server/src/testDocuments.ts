/** Turns an uploaded regulation into plain text. The file type comes from its bytes. */
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { HttpError } from './errors.ts';

export async function extractDocumentText(buf: Buffer): Promise<string> {
  let text: string;
  const magic = buf.subarray(0, 4).toString('latin1');
  try {
    if (magic.startsWith('%PDF')) {
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      text = (await extractText(pdf, { mergePages: true })).text;
    } else if (magic === 'PK\u0003\u0004') {
      text = (await mammoth.extractRawText({ buffer: buf })).value;
    } else {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    }
  } catch {
    throw new HttpError(415, "Faylni o'qib bo'lmadi. PDF, DOCX yoki TXT yuklang.");
  }
  const clean = text.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length < 200) {
    throw new HttpError(400, "Fayldan yetarli matn olinmadi. Skanerlangan PDF bo'lsa, matnli nusxasini yuklang.");
  }
  return clean;
}
