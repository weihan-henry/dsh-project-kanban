import DOMPurify from 'dompurify'
import { marked } from 'marked'

const ALLOWED_TAGS = [
  'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'del', 's', 'code', 'pre', 'blockquote',
  'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'input',
]

const PURIFY_CONFIG = {
  ALLOWED_TAGS,
  ALLOWED_ATTR: ['href', 'title', 'class', 'type', 'checked', 'disabled', 'start'],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|#)/i,
  FORBID_TAGS: ['img', 'picture', 'video', 'audio', 'svg', 'math', 'iframe', 'form', 'button', 'textarea', 'select', 'style', 'link', 'meta'],
  FORBID_ATTR: ['style', 'srcset', 'src', 'action', 'formaction'],
}

export function renderMarkdown(text) {
  if (typeof text !== 'string' || text.trim() === '') return { __html: '' }
  try {
    const raw = marked.parse(text, { async: false, gfm: true, breaks: false })
    if (typeof raw !== 'string') return { __html: '' }
    return { __html: DOMPurify.sanitize(raw, PURIFY_CONFIG) }
  } catch {
    return { __html: '' }
  }
}
