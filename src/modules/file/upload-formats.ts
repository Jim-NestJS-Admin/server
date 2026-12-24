import { OFFICE } from './office.js';
export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;
export const UPLOAD_MIMES: Readonly<Record<string, string>> = Object.freeze({
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  docx: OFFICE.docx.mime,
  xlsx: OFFICE.xlsx.mime,
  pptx: OFFICE.pptx.mime,
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/x-m4a',
  zip: 'application/zip',
  txt: 'text/plain',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
});
export const SUPPORTED = Object.freeze(Object.keys(UPLOAD_MIMES));
