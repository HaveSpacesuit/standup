import { JSDOM } from 'jsdom'

// StrataKit's Icon inlines data-URI icons (as in the single-file build) through the Sanitizer API, which jsdom lacks.
const jsdomWindow = Object.getOwnPropertyDescriptor(JSDOM.prototype, 'window')!
Object.defineProperty(JSDOM.prototype, 'window', {
  ...jsdomWindow,
  get(this: JSDOM) {
    const window = jsdomWindow.get!.call(this) as unknown as Record<string, any>
    if (!window.Sanitizer) {
      window.Sanitizer = class { allowElement() {} }
      window.HTMLTemplateElement.prototype.setHTML = function (this: HTMLTemplateElement, html: string) { this.innerHTML = html }
    }
    return window
  },
})

if (typeof globalThis.Node === 'undefined') {
  Object.defineProperty(globalThis, 'Node', {
    configurable: true,
    writable: true,
    value: class NodeTestGlobal {
      static readonly DOCUMENT_NODE = 9
    },
  })
}
