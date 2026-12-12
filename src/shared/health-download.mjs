import { openBytes } from './sealed.mjs';

export function isHealthEnvelope(file) {
  return file.buffer.subarray(0, 4).toString('ascii') === 'SGL1' || file.name.endsWith('.sealed');
}

export function openHealthDownload(file) {
  const buffer = openBytes(file.buffer);
  const name = file.name.replace(/(?:\.sealed)+$/i, '');
  const pdf = buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  const png = buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpg = buffer.subarray(0, 3).equals(Buffer.from([255,216,255]));
  const mime = pdf ? 'application/pdf' : png ? 'image/png' : jpg ? 'image/jpeg' : /\.txt$/i.test(name) ? 'text/plain; charset=utf-8' : 'application/octet-stream';
  return { ...file, name, mime, byte_size: buffer.length, buffer };
}
