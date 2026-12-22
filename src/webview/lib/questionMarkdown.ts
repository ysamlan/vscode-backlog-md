import DOMPurify from 'dompurify';

// Limit the host-rendered HTML to Markdown presentation elements.
export function markdown(html: string) {
  return (container: HTMLDivElement) =>
    container.replaceChildren(
      DOMPurify.sanitize(html, {
        RETURN_DOM_FRAGMENT: true,
        ALLOWED_TAGS: [
          'p',
          'strong',
          'em',
          'del',
          'code',
          'pre',
          'br',
          'hr',
          'blockquote',
          'a',
          'img',
          'ul',
          'ol',
          'li',
          'h1',
          'h2',
          'h3',
          'h4',
          'h5',
          'h6',
          'table',
          'thead',
          'th',
          'tbody',
          'td',
          'tr',
        ],
        ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'start'],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
      }) ?? ''
    );
}
