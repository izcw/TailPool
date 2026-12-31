import type { FileDetails } from '../FileInfo'
import type { Listing } from './zip'
import type { Bytes, ReadSource } from './source'

export type ReaderInput = {
  source: ReadSource
  name: string
  suffix: string
  signal: AbortSignal
  compact: boolean
}
export type Table = {
  kind: 'table'
  rows: string[][]
  rowStart?: number
  colStart?: number
  partial?: boolean
}
export type Span = { text: string; bold?: boolean; italic?: boolean }
export type Block =
  | { kind: 'title' | 'heading' | 'p' | 'quote' | 'bullet' | 'code'; text: string; spans?: Span[] }
  | { kind: 'grid'; rows: string[][] }
  | { kind: 'image'; blob: Blob; alt?: string }
export type Article = { kind: 'article'; blocks: Block[]; partial?: boolean; slide?: boolean }
export type Archive = {
  kind: 'archive'
  entries: Listing[]
  format: string
  partial?: boolean
  member?: (entry: Listing) => ((signal: AbortSignal) => Promise<Bytes>) | undefined
}
export type Plain = { kind: 'plain'; value: string; encoding: string; partial?: boolean }
export type FileSummary = {
  kind: 'summary'
  format?: string
  facts?: [string, string][]
  reason?: 'limit' | 'locked' | 'damaged' | 'unsupported'
}
export type Page =
  | Table
  | Article
  | Archive
  | Plain
  | FileSummary
  | { kind: 'pdf' }
  | { kind: 'image'; blob: Blob; extracted?: boolean }
  | { kind: 'font'; data: Bytes }
  | { kind: 'palette'; colors: string[] }
export type Publication = {
  first: Page
  details?: FileDetails
  pages?: {
    mode: 'sheets' | 'slides' | 'chapters' | 'images'
    labels: string[]
    load: (index: number, signal: AbortSignal) => Promise<Page>
  }
}
export const gridLimit = (compact: boolean) =>
  compact
    ? { rows: 8, cols: 6, cells: 48, chars: 3000 }
    : { rows: 1000, cols: 64, cells: 20000, chars: 512000 }
