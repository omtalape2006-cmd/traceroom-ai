export const get = (selector) => document.querySelector(selector);
export const make = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) {
    element.textContent = text;
  }
  if (className) {
    element.className = className;
  }
  return element;
};

export async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const body = await response.json();
    throw new Error(body.error || 'The server returned an error.');
  }
  return response;
}
