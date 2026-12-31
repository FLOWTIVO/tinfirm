/** Has the browser save `content` as a file named `name`. */
export function saveFile(content: Blob, name: string): void {
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Once the click has started the download: before it, some browsers save nothing.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
