export function getSearchHighlightScript(): string {
  return `
    function highlightSearch(value, search) {
      const text = String(value || '');
      const query = String(search || '').trim();
      if (!query) { return escapeHtml(text); }
      const at = text.toLowerCase().indexOf(query.toLowerCase());
      return at < 0 ? escapeHtml(text) : escapeHtml(text.slice(0,at)) + '<mark>' +
        escapeHtml(text.slice(at,at+query.length)) + '</mark>' + escapeHtml(text.slice(at+query.length));
    }
  `;
}
