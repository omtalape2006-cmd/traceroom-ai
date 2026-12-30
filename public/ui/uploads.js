import { addTextSources, parseIncident, maxInputBytes } from '/incident-input.mjs';

export async function readFiles(files, type, previous) {
  if (files.reduce((sum, file) => sum + file.size, 0) > maxInputBytes) {
    throw new Error('Choose up to 64 KiB of files per upload.');
  }
  const jsonFile = files.some((file) => /\.json$/i.test(file.name));
  if (jsonFile && files.length !== 1) {
    throw new Error('Import one incident JSON at a time, or select text files together.');
  }
  if (!jsonFile && files.some((file) => !/\.(log|txt)$/i.test(file.name))) {
    throw new Error('Choose .log, .txt, or incident .json files.');
  }
  const contents = await Promise.all(
    files.map(async (file) => ({ name: file.name, text: await file.text() }))
  );
  return jsonFile
    ? parseIncident(JSON.parse(contents[0].text))
    : addTextSources(contents, type, previous);
}
