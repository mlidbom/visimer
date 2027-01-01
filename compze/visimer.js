// What dist/visimer.min.js exports: all that upstream's packages and Mermaid export, unchanged. Mermaid has a default export alone,
// which needs a name here.
export * from '@visimer/core'
export * from '@visimer/dom/all'
export { default as mermaid } from 'mermaid13'
