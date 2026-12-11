try {
  const mode = localStorage.getItem("ritm.theme");
  if (mode === "light" || mode === "dark") document.documentElement.style.colorScheme = mode;
} catch {
  // При запрете хранилища браузер использует системную тему.
}
