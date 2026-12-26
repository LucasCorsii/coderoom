/** Baixa um arquivo de texto, tudo no navegador: nada passa pelo servidor. */
export function downloadTextFile(fileName: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revogar logo depois dá tempo ao navegador de iniciar o download.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
