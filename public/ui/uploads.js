import { addTextSources, parseIncident, maxInputBytes, maxTextBytes } from '/incident-input.mjs';

export async function readFiles(files, type, previous) {
  const jsonFile = files.some((file) => /\.json$/i.test(file.name));
  const size = files.reduce((sum, file) => sum + file.size, 0);
  if (size > (jsonFile ? maxInputBytes : maxTextBytes)) {
    throw new Error(
      jsonFile
        ? 'Choose an incident JSON of up to 64 KiB.'
        : 'Choose up to 10 MiB of text files per upload.'
    );
  }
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
