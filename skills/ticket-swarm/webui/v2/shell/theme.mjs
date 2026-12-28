export function applyTheme() {
  const theme = localStorage.getItem('webui.theme');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  }
}
