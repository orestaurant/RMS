/**
 * High-Speed In-Memory Cache Manager for Menu & Categories
 * Eliminates redundant PostgreSQL queries and delivers sub-5ms API response times.
 */

import dns from 'dns'
import { inflateRawSync, inflateSync } from 'zlib'
import { invalidatePOSMenuCache } from './pos-cache'

// Prefer IPv4 on Windows/dual-stack hosts where broken IPv6 routes cause fetch stalls/timeouts
try {
  dns.setDefaultResultOrder('ipv4first')
} catch {
  // Ignore in edge/non-Node runtimes
}

export interface CachedRecipeIngredient {
  inventoryItemId?: string
  rawMaterialId?: string
  sku?: string
  ingredientName: string
  quantity: number
  unit: string
}

export interface CachedMenuItem {
  id: string
  name: string
  description: string
  categoryId: string
  restaurantId: string
  category: string
  price: number
  costPrice?: number
  image?: string
  isVeg: boolean
  isVegan: boolean
  isSpicy: boolean
  spiceLevel: number
  isAvailable: boolean
  prepTime: number
  allergens?: string
  rating: number
  tags: string[]
  recipe?: CachedRecipeIngredient[]
  variants: Array<{
    id: string
    name: string
    price: number
  }>
}

export interface CachedCategory {
  id: string
  name: string
  description: string
  restaurantId?: string
  restaurantName?: string | null
  displayOrder: number
  isActive: boolean
  status: string
  itemCount: number
}

// 60-second default TTL (mutations instantly invalidate or update the cache)
const MENU_CACHE_TTL = 60_000
let menuCacheVersion = 1

export function getMenuCacheVersion(): number {
  return menuCacheVersion
}

let menuItemsCache: {
  data: CachedMenuItem[]
  timestamp: number
} | null = null

const categoriesCacheMap = new Map<string, { data: CachedCategory[]; timestamp: number }>()
const itemIdToCategoryMap = new Map<string, string>()

/**
 * Get all cached menu items if still fresh
 */
export function getCachedMenuItems(ttlMs: number = MENU_CACHE_TTL): CachedMenuItem[] | null {
  if (menuItemsCache && Date.now() - menuItemsCache.timestamp < ttlMs) {
    return menuItemsCache.data
  }
  return null
}

/**
 * Cache full list of menu items and index itemId -> categoryName
 */
export function setCachedMenuItems(items: CachedMenuItem[]): void {
  menuItemsCache = {
    data: items,
    timestamp: Date.now(),
  }

  // Build high-speed lookup index for KDS and live orders
  for (const item of items) {
    if (item.id && item.category) {
      itemIdToCategoryMap.set(item.id, item.category)
    }
  }
}

/**
 * Fast lookup of category name by menuItemId (0.001ms in-memory lookup)
 */
export function getCategoryNameByItemId(itemId: string): string | undefined {
  return itemIdToCategoryMap.get(itemId)
}

/**
 * Get cached categories by restaurantId (or 'all')
 */
export function getCachedCategories(
  restaurantId: string = 'all',
  ttlMs: number = MENU_CACHE_TTL
): CachedCategory[] | null {
  const entry = categoriesCacheMap.get(restaurantId)
  if (entry && Date.now() - entry.timestamp < ttlMs) {
    return entry.data
  }
  return null
}

/**
 * Set cached categories
 */
export function setCachedCategories(restaurantId: string = 'all', data: CachedCategory[]): void {
  categoriesCacheMap.set(restaurantId, {
    data,
    timestamp: Date.now(),
  })
}

/**
 * Instantly update item availability in memory cache (zero-latency toggle)
 */
export function updateCachedItemAvailability(itemId: string, isAvailable: boolean): void {
  menuCacheVersion++
  if (menuItemsCache?.data) {
    menuItemsCache.data = menuItemsCache.data.map((item) =>
      item.id === itemId ? { ...item, isAvailable } : item
    )
    menuItemsCache.timestamp = Date.now()
  }
  invalidatePOSMenuCache()
}

/**
 * Optimistically prepend a newly created menu item to cache for instant sub-millisecond retrieval
 */
export function addCachedMenuItem(item: CachedMenuItem): void {
  menuCacheVersion++
  if (menuItemsCache?.data) {
    menuItemsCache.data = [item, ...menuItemsCache.data.filter((i) => i.id !== item.id)]
    menuItemsCache.timestamp = Date.now()
    if (item.id && item.category) {
      itemIdToCategoryMap.set(item.id, item.category)
    }
  }
  categoriesCacheMap.clear()
  invalidatePOSMenuCache()
}

/**
 * Optimistically update a single menu item in cache without forcing a cold DB reload
 */
export function updateCachedMenuItem(updated: Partial<CachedMenuItem> & { id: string }): void {
  menuCacheVersion++
  if (menuItemsCache?.data) {
    menuItemsCache.data = menuItemsCache.data.map((item) =>
      item.id === updated.id ? { ...item, ...updated } : item
    )
    menuItemsCache.timestamp = Date.now()
    if (updated.category) {
      itemIdToCategoryMap.set(updated.id, updated.category)
    }
  }
  categoriesCacheMap.clear()
  invalidatePOSMenuCache()
}

/**
 * Optimistically update a category in both category cache and menu item cache
 */
export function updateCachedCategory(
  categoryId: string,
  updates: { name: string; description: string }
): void {
  for (const [key, entry] of categoriesCacheMap.entries()) {
    categoriesCacheMap.set(key, {
      data: entry.data.map((cat) =>
        cat.id === categoryId
          ? { ...cat, name: updates.name, description: updates.description }
          : cat
      ),
      timestamp: Date.now(),
    })
  }

  if (menuItemsCache?.data) {
    menuItemsCache.data = menuItemsCache.data.map((item) => {
      if (item.categoryId === categoryId) {
        itemIdToCategoryMap.set(item.id, updates.name)
        return { ...item, category: updates.name }
      }
      return item
    })
    menuItemsCache.timestamp = Date.now()
  }

  invalidatePOSMenuCache()
}

/**
 * Optimistically append a newly created category into warm caches
 */
export function addCachedCategory(cat: CachedCategory): void {
  for (const [key, entry] of categoriesCacheMap.entries()) {
    categoriesCacheMap.set(key, {
      data: [...entry.data.filter((c) => c.id !== cat.id), cat],
      timestamp: Date.now(),
    })
  }
  invalidatePOSMenuCache()
}

/**
 * Optimistically remove a deleted menu item from cache
 */
export function removeCachedMenuItem(itemId: string): void {
  menuCacheVersion++
  if (menuItemsCache?.data) {
    menuItemsCache.data = menuItemsCache.data.filter((i) => i.id !== itemId)
    menuItemsCache.timestamp = Date.now()
    itemIdToCategoryMap.delete(itemId)
  }
  categoriesCacheMap.clear()
  invalidatePOSMenuCache()
}

/**
 * Invalidate all menu-related caches on create/update/delete mutations
 */
export function invalidateAllMenuCaches(): void {
  menuCacheVersion++
  menuItemsCache = null
  categoriesCacheMap.clear()
  invalidatePOSMenuCache()
}

// ─────────────────────────────────────────────────────────────────────────────
// Menu Scan & Document Parsing Engine (Images, PDF, Word .docx, CSV, TXT)
// ─────────────────────────────────────────────────────────────────────────────

export interface ParsedMenuVariant {
  name: string
  price: number
}

export interface ParsedMenuItem {
  name: string
  category: string
  price: number
  description: string
  isVeg: boolean
  isSpicy: boolean
  prepTime: number
  variants?: ParsedMenuVariant[]
  confidence?: number
}

export interface ParsedMenuResult {
  categories: string[]
  items: ParsedMenuItem[]
  warnings: string[]
  parserEngine: 'gemini-vision' | 'openai-vision' | 'document-parser' | 'text-parser'
  extractedTextPreview?: string
}

export interface UploadedMenuSource {
  name: string
  mimeType: string
  buffer: Buffer
}

const NON_VEG_PATTERN =
  /\b(chicken|mutton|lamb|fish|prawn|prawns|shrimp|egg|eggs|keema|kheema|meat|pork|beef|bacon|ham|crab|lobster|pomfret|surmai|rogan\s*josh|seekh|murgh|murg|non[\s-]*veg|pepperoni|salami|tuna|salmon|duck|turkey)\b/i

const SPICY_PATTERN =
  /\b(spicy|chilli|chili|mirch|mirchi|schezwan|szechuan|vindaloo|kolhapuri|madras|arrabbiata|jalapeno|pepper|peri[\s-]*peri|hot|masala|tikka|kadai|karahi|bhuna|tandoori)\b/i

const VEG_MARKER_PATTERN = /(\[\s*v\s*\]|\(\s*veg\s*\)|pure\s*veg|🟢)/gi
const NON_VEG_MARKER_PATTERN = /(\[\s*nv\s*\]|\(\s*non[\s-]*veg\s*\)|🔴)/gi

function inferMenuFlags(name: string, description = '', rawLine = ''): { isVeg: boolean; isSpicy: boolean } {
  const combined = `${name} ${description} ${rawLine}`
  const explicitNonVeg = NON_VEG_MARKER_PATTERN.test(combined)
  NON_VEG_MARKER_PATTERN.lastIndex = 0
  const explicitVeg = VEG_MARKER_PATTERN.test(combined)
  VEG_MARKER_PATTERN.lastIndex = 0

  const isNonVeg = explicitNonVeg || (!explicitVeg && NON_VEG_PATTERN.test(combined))
  const isSpicy = SPICY_PATTERN.test(combined)
  return { isVeg: !isNonVeg, isSpicy }
}

function cleanDishText(text: string): string {
  return text
    .replace(VEG_MARKER_PATTERN, '')
    .replace(NON_VEG_MARKER_PATTERN, '')
    .replace(/^[\d]+[.)\s-]+/, '')
    .replace(/[•·●▪▫]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
}

/**
 * Pure Node.js DOCX (ZIP -> word/document.xml) text extractor using built-in zlib.
 */
export function extractTextFromDocxBuffer(buffer: Buffer): string {
  try {
    // Locate End of Central Directory (PK\x05\x06)
    let eocdOffset = -1
    const minOffset = Math.max(0, buffer.length - 65557)
    for (let i = buffer.length - 22; i >= minOffset; i--) {
      if (
        buffer[i] === 0x50 &&
        buffer[i + 1] === 0x4b &&
        buffer[i + 2] === 0x05 &&
        buffer[i + 3] === 0x06
      ) {
        eocdOffset = i
        break
      }
    }

    let documentXml = ''

    if (eocdOffset !== -1) {
      const cdSize = buffer.readUInt32LE(eocdOffset + 12)
      const cdOffset = buffer.readUInt32LE(eocdOffset + 16)
      let pos = cdOffset
      const cdEnd = Math.min(buffer.length, cdOffset + cdSize)

      while (pos + 46 <= cdEnd) {
        if (
          buffer[pos] !== 0x50 ||
          buffer[pos + 1] !== 0x4b ||
          buffer[pos + 2] !== 0x01 ||
          buffer[pos + 3] !== 0x02
        ) {
          break
        }
        const compressionMethod = buffer.readUInt16LE(pos + 10)
        const compressedSize = buffer.readUInt32LE(pos + 20)
        const fileNameLen = buffer.readUInt16LE(pos + 28)
        const extraLen = buffer.readUInt16LE(pos + 30)
        const commentLen = buffer.readUInt16LE(pos + 32)
        const localHeaderOffset = buffer.readUInt32LE(pos + 42)
        const fileName = buffer.toString('utf8', pos + 46, pos + 46 + fileNameLen)

        if (fileName === 'word/document.xml') {
          const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26)
          const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28)
          const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen
          const slice = buffer.subarray(dataStart, dataStart + compressedSize)
          if (compressionMethod === 0) {
            documentXml = slice.toString('utf8')
          } else if (compressionMethod === 8) {
            documentXml = inflateRawSync(slice).toString('utf8')
          }
          break
        }

        pos += 46 + fileNameLen + extraLen + commentLen
      }
    }

    if (!documentXml) return ''

    // Preserve table cells with spaces and paragraphs/rows with newlines
    const normalizedXml = documentXml
      .replace(/<\/w:tc>/g, '  ')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:tab\s*\/>/g, '  ')
      .replace(/<w:br\s*\/>/g, '\n')
      .replace(/<[^>]+>/g, '')

    return decodeXmlEntities(normalizedXml)
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
  } catch (err) {
    console.warn('DOCX extraction failed:', err)
    return ''
  }
}

function decodePdfLiteralString(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[++i]
      if (next === 'n') out += '\n'
      else if (next === 'r') out += '\r'
      else if (next === 't') out += '\t'
      else if (next >= '0' && next <= '7') {
        let oct = next
        while (oct.length < 3 && i + 1 < raw.length && raw[i + 1] >= '0' && raw[i + 1] <= '7') {
          oct += raw[++i]
        }
        out += String.fromCharCode(parseInt(oct, 8))
      } else {
        out += next
      }
    } else {
      out += ch
    }
  }
  return out
}

function extractTextTokensFromPdfContent(content: string): string[] {
  const lines: string[] = []
  const btRegex = /BT([\s\S]*?)ET/g
  let btMatch: RegExpExecArray | null

  while ((btMatch = btRegex.exec(content)) !== null) {
    const block = btMatch[1]
    const opRegex = /(\[(?:[^[\]]|\([^)]*\))*\]|\((?:\\.|[^\\()])*\))\s*(?:Tj|TJ|'|")/g
    let opMatch: RegExpExecArray | null
    let currentLine = ''

    while ((opMatch = opRegex.exec(block)) !== null) {
      const token = opMatch[1]
      if (token.startsWith('(')) {
        currentLine += decodePdfLiteralString(token.slice(1, -1))
      } else if (token.startsWith('[')) {
        const innerRegex = /\((?:\\.|[^\\()])*\)/g
        let innerMatch: RegExpExecArray | null
        while ((innerMatch = innerRegex.exec(token)) !== null) {
          currentLine += decodePdfLiteralString(innerMatch[0].slice(1, -1))
        }
      }
      if (/\b(?:Td|TD|T\*)\b/.test(block.slice(opMatch.index, opMatch.index + 40))) {
        if (currentLine.trim()) lines.push(currentLine.trim())
        currentLine = ''
      } else {
        currentLine += ' '
      }
    }

    if (currentLine.trim()) {
      lines.push(currentLine.trim())
    }
  }

  return lines
}

/**
 * Pure Node.js PDF text extractor (supports uncompressed & FlateDecode streams).
 */
export function extractTextFromPdfBuffer(buffer: Buffer): string {
  try {
    const latin1 = buffer.toString('latin1')
    const extractedChunks: string[] = []

    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g
    let match: RegExpExecArray | null
    while ((match = streamRegex.exec(latin1)) !== null) {
      const headerWindow = latin1.slice(Math.max(0, match.index - 220), match.index)
      const streamBytes = Buffer.from(match[1], 'latin1')
      let decoded = ''

      if (/\/FlateDecode/i.test(headerWindow)) {
        try {
          decoded = inflateSync(streamBytes).toString('latin1')
        } catch {
          try {
            decoded = inflateRawSync(streamBytes).toString('latin1')
          } catch {
            decoded = ''
          }
        }
      } else {
        decoded = match[1]
      }

      if (decoded && decoded.includes('BT')) {
        extractedChunks.push(...extractTextTokensFromPdfContent(decoded))
      }
    }

    // Fallback for plain uncompressed PDFs outside stream blocks
    if (extractedChunks.length === 0 && latin1.includes('BT')) {
      extractedChunks.push(...extractTextTokensFromPdfContent(latin1))
    }

    return extractedChunks
      .map((line) => line.replace(/[^\x20-\x7E\u00A0-\u024F₹]/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((line) => line.length >= 2)
      .join('\n')
  } catch (err) {
    console.warn('PDF text extraction failed:', err)
    return ''
  }
}

function parseCsvRow(row: string, delimiter: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < row.length; i++) {
    const ch = row[i]
    if (ch === '"') {
      if (inQuotes && row[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

/**
 * Deterministic menu text/CSV/DOCX parser that extracts categories, dishes, prices, Half/Full variants, and Veg/Spicy flags.
 */
export function parseMenuTextToCatalog(rawText: string): ParsedMenuResult {
  const warnings: string[] = []
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/\t/g, '  ').trim())
    .filter((l) => l.length > 0)

  if (rawLines.length === 0) {
    return {
      categories: [],
      items: [],
      warnings: ['No readable menu lines were found in the provided input.'],
      parserEngine: 'text-parser',
    }
  }

  // 1. Check for CSV / TSV tabular menu
  const firstLine = rawLines[0]
  const csvDelimiter =
    firstLine.includes('\t') && firstLine.split('\t').length >= 2
      ? '\t'
      : firstLine.includes(',') && firstLine.split(',').length >= 2
        ? ','
        : null

  if (csvDelimiter && /(name|item|dish|product).*(price|rate|cost|amount)|(price|rate|cost).*(name|item|dish)/i.test(firstLine)) {
    const headers = parseCsvRow(firstLine, csvDelimiter).map((h) => h.toLowerCase())
    const nameIdx = headers.findIndex((h) => /(name|item|dish|product)/.test(h))
    const priceIdx = headers.findIndex((h) => /(price|rate|mrp|amount)/.test(h))
    const catIdx = headers.findIndex((h) => /(category|section|group|type)/.test(h))
    const descIdx = headers.findIndex((h) => /(desc|detail|note|ingredient)/.test(h))
    const vegIdx = headers.findIndex((h) => /(veg|diet)/.test(h))

    const items: ParsedMenuItem[] = []
    const catSet = new Set<string>()
    const seen = new Set<string>()

    for (let r = 1; r < rawLines.length; r++) {
      const cols = parseCsvRow(rawLines[r], csvDelimiter)
      const rawName = cleanDishText(cols[nameIdx] || '')
      const rawPrice = Number(String(cols[priceIdx] || '').replace(/[^0-9.]/g, ''))
      if (!rawName || !Number.isFinite(rawPrice) || rawPrice <= 0) continue

      const category = cleanDishText((catIdx >= 0 ? cols[catIdx] : '') || 'Main Course') || 'Main Course'
      const description = descIdx >= 0 ? (cols[descIdx] || '').trim() : ''
      const vegCell = vegIdx >= 0 ? (cols[vegIdx] || '').toLowerCase() : ''
      const inferred = inferMenuFlags(rawName, description, vegCell)
      const isVeg = vegCell
        ? !/(non|nv|false|0|no)/.test(vegCell)
        : inferred.isVeg

      const dedupeKey = `${category.toLowerCase()}::${rawName.toLowerCase()}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      catSet.add(category)

      items.push({
        name: rawName,
        category,
        price: rawPrice,
        description,
        isVeg,
        isSpicy: inferred.isSpicy,
        prepTime: 15,
        confidence: 0.96,
      })
    }

    if (items.length > 0) {
      return {
        categories: Array.from(catSet),
        items,
        warnings,
        parserEngine: 'document-parser',
        extractedTextPreview: rawLines.slice(0, 12).join('\n'),
      }
    }
  }

  // 2. Line-by-line intelligent restaurant menu parser
  const items: ParsedMenuItem[] = []
  const catSet = new Set<string>()
  const seen = new Set<string>()
  let currentCategory = 'Main Course'

  const priceTokenRegex = /(?:₹|rs\.?|inr|\$)?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?/gi

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]
    // Skip common noise lines
    if (/^(page\s*\d+|menu|gst|taxes\s+extra|thank\s+you|home\s+delivery|call\s*:|ph\s*:|\+?\d{10,})$/i.test(line)) {
      continue
    }

    // Explicit markdown or colon category header
    const headingMatch = line.match(/^#{1,4}\s*(.+)$/) || line.match(/^([A-Za-z &/+-]{3,40}):\s*$/)
    if (headingMatch && !/\d/.test(headingMatch[1])) {
      currentCategory = cleanDishText(headingMatch[1]) || currentCategory
      continue
    }

    // Check for multi-price pattern: "Dish Name  180 / 320" or "Dish Name Half 180 Full 320"
    const halfFullMatch = line.match(
      /^(.+?)\s+(?:half|h|reg|regular|small|s)\s*[:\-]?\s*(?:₹|rs\.?|inr)?\s*(\d{1,5}(?:\.\d{1,2})?)\s*[/|,\s]+\s*(?:full|f|large|l|xl)\s*[:\-]?\s*(?:₹|rs\.?|inr)?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?$/i
    )
    if (halfFullMatch) {
      const name = cleanDishText(halfFullMatch[1])
      const p1 = Number(halfFullMatch[2])
      const p2 = Number(halfFullMatch[3])
      if (name.length >= 2 && p1 > 0 && p2 > 0) {
        const dedupeKey = `${currentCategory.toLowerCase()}::${name.toLowerCase()}`
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey)
          catSet.add(currentCategory)
          const flags = inferMenuFlags(name, '', line)
          items.push({
            name,
            category: currentCategory,
            price: p1,
            description: '',
            isVeg: flags.isVeg,
            isSpicy: flags.isSpicy,
            prepTime: 15,
            variants: [
              { name: 'Half', price: p1 },
              { name: 'Full', price: p2 },
            ],
            confidence: 0.9,
          })
        }
        continue
      }
    }

    const slashMultiMatch = line.match(
      /^(.+?)\s+(?:₹|rs\.?|inr)?\s*(\d{2,5}(?:\.\d{1,2})?)\s*\/\s*(?:₹|rs\.?|inr)?\s*(\d{2,5}(?:\.\d{1,2})?)\s*(?:\/-)?$/i
    )
    if (slashMultiMatch) {
      const name = cleanDishText(slashMultiMatch[1].replace(/[-–—.|]+$/, ''))
      const p1 = Number(slashMultiMatch[2])
      const p2 = Number(slashMultiMatch[3])
      if (name.length >= 2 && p1 > 0 && p2 > 0) {
        const dedupeKey = `${currentCategory.toLowerCase()}::${name.toLowerCase()}`
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey)
          catSet.add(currentCategory)
          const flags = inferMenuFlags(name, '', line)
          items.push({
            name,
            category: currentCategory,
            price: p1,
            description: '',
            isVeg: flags.isVeg,
            isSpicy: flags.isSpicy,
            prepTime: 15,
            variants: [
              { name: 'Half', price: p1 },
              { name: 'Full', price: p2 },
            ],
            confidence: 0.88,
          })
        }
        continue
      }
    }

    // Standard single-price line: "Paneer Tikka ...... ₹260" or "Paneer Tikka - 260/-"
    const singlePriceMatch = line.match(
      /^(.+?)\s*(?:[-–—.|:]|\s)+\s*(?:₹|rs\.?|inr|\$)?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?$/i
    )
    if (singlePriceMatch) {
      let rawDish = singlePriceMatch[1].replace(/[-–—.|]+$/, '').trim()
      const priceVal = Number(singlePriceMatch[2])

      // Ignore likely phone numbers or years (> 25000) unless plausible
      if (rawDish.length >= 2 && Number.isFinite(priceVal) && priceVal > 0 && priceVal <= 25000) {
        let description = ''
        const parenDesc = rawDish.match(/^(.+?)\s*\(([^)]{4,})\)$/)
        if (parenDesc && !/^(veg|non[\s-]*veg)$/i.test(parenDesc[2])) {
          rawDish = parenDesc[1].trim()
          description = parenDesc[2].trim()
        }

        // Check if next line is an unpriced description line
        const nextLine = rawLines[i + 1]
        if (
          nextLine &&
          !priceTokenRegex.test(nextLine) &&
          nextLine.length > 15 &&
          nextLine.length < 140 &&
          nextLine === nextLine.toLowerCase() || (nextLine && /^[a-z]/.test(nextLine))
        ) {
          priceTokenRegex.lastIndex = 0
          description = description ? `${description} — ${nextLine}` : nextLine
          i++
        }
        priceTokenRegex.lastIndex = 0

        const name = cleanDishText(rawDish)
        if (name.length >= 2) {
          const dedupeKey = `${currentCategory.toLowerCase()}::${name.toLowerCase()}`
          if (!seen.has(dedupeKey)) {
            seen.add(dedupeKey)
            catSet.add(currentCategory)
            const flags = inferMenuFlags(name, description, line)
            items.push({
              name,
              category: currentCategory,
              price: priceVal,
              description,
              isVeg: flags.isVeg,
              isSpicy: flags.isSpicy,
              prepTime: 15,
              confidence: 0.87,
            })
          }
          continue
        }
      }
    }

    // Detect category header line (no numbers, short, title/upper case, followed by items)
    if (!/\d/.test(line) && line.length >= 3 && line.length <= 42) {
      const cleanedHeading = cleanDishText(line.replace(/[:\-–—]+$/, ''))
      if (cleanedHeading.length >= 3 && cleanedHeading.split(/\s+/).length <= 5) {
        currentCategory = cleanedHeading
      }
    }
  }

  if (items.length === 0) {
    warnings.push(
      'Could not automatically detect dish prices. Make sure each line includes a dish name and price (e.g. "Paneer Tikka - 260").'
    )
  }

  return {
    categories: Array.from(catSet),
    items,
    warnings,
    parserEngine: 'text-parser',
    extractedTextPreview: rawLines.slice(0, 12).join('\n'),
  }
}

const AI_MENU_PROMPT = `You are a restaurant menu digitization expert. Extract EVERY dish/beverage from the provided restaurant menu image(s), PDF, or text into strict JSON.
Return ONLY valid JSON with this exact schema:
{
  "categories": ["Starters", "Main Course"],
  "items": [
    {
      "name": "Paneer Tikka",
      "category": "Starters",
      "price": 260,
      "description": "",
      "isVeg": true,
      "isSpicy": false,
      "prepTime": 15,
      "variants": [{ "name": "Half", "price": 180 }, { "name": "Full", "price": 320 }],
      "confidence": 0.95
    }
  ],
  "warnings": []
}
Rules:
- If an item has multiple sizes/portions (Half/Full, Small/Medium/Large, Regular/Large), set "price" to the base/smallest numeric price and list all portions in "variants". Otherwise omit "variants" or leave [].
- "price" must be a positive number (no currency symbols).
- Keep "description" empty string "" unless a brief description is explicitly printed on the menu.
- Infer "isVeg" accurately from green/red dots, [V]/[NV], or dish ingredients (chicken/mutton/fish/egg/prawns = false).
- Group items cleanly under their menu section/category name (default "Main Course" if none visible).
- Do not invent dishes that are not in the menu.`

function normalizeAiParsedPayload(
  rawJson: any,
  engine: ParsedMenuResult['parserEngine']
): ParsedMenuResult {
  const rawItems = Array.isArray(rawJson?.items) ? rawJson.items : []
  const items: ParsedMenuItem[] = []
  const catSet = new Set<string>()
  const seen = new Set<string>()

  for (const row of rawItems) {
    const name = cleanDishText(String(row?.name || ''))
    const price = Number(row?.price)
    if (!name || !Number.isFinite(price) || price < 0) continue

    const category = cleanDishText(String(row?.category || 'Main Course')) || 'Main Course'
    const dedupeKey = `${category.toLowerCase()}::${name.toLowerCase()}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    catSet.add(category)

    const variants: ParsedMenuVariant[] = Array.isArray(row?.variants)
      ? row.variants
          .map((v: any) => ({
            name: String(v?.name || '').trim(),
            price: Number(v?.price),
          }))
          .filter((v: ParsedMenuVariant) => v.name && Number.isFinite(v.price) && v.price >= 0)
      : []

    const description = String(row?.description || '').trim()
    const inferred = inferMenuFlags(name, description)

    items.push({
      name,
      category,
      price: price > 0 ? price : variants[0]?.price || 0,
      description,
      isVeg: typeof row?.isVeg === 'boolean' ? row.isVeg : inferred.isVeg,
      isSpicy: typeof row?.isSpicy === 'boolean' ? row.isSpicy : inferred.isSpicy,
      prepTime: Number.isFinite(Number(row?.prepTime)) && Number(row?.prepTime) > 0 ? Number(row.prepTime) : 15,
      variants: variants.length > 0 ? variants : undefined,
      confidence: Number.isFinite(Number(row?.confidence)) ? Number(row.confidence) : 0.92,
    })
  }

  return {
    categories: Array.from(catSet),
    items: items.filter((i) => i.price > 0),
    warnings: Array.isArray(rawJson?.warnings) ? rawJson.warnings.map(String) : [],
    parserEngine: engine,
  }
}

function extractJsonObjectFromModelText(rawText: string): any | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  if (!cleaned) return null
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        // Fall through to truncated-array recovery
      }
    }
    // Recover complete item objects if response was truncated mid-stream
    const itemsKeyIdx = cleaned.indexOf('"items"')
    if (itemsKeyIdx !== -1) {
      const arrayStart = cleaned.indexOf('[', itemsKeyIdx)
      if (arrayStart !== -1) {
        const recovered: any[] = []
        let depth = 0
        let objStart = -1
        let inString = false
        let escaped = false
        for (let i = arrayStart + 1; i < cleaned.length; i++) {
          const ch = cleaned[i]
          if (escaped) {
            escaped = false
            continue
          }
          if (ch === '\\') {
            if (inString) escaped = true
            continue
          }
          if (ch === '"') {
            inString = !inString
            continue
          }
          if (inString) continue
          if (ch === '{') {
            if (depth === 0) objStart = i
            depth++
          } else if (ch === '}') {
            depth--
            if (depth === 0 && objStart !== -1) {
              try {
                recovered.push(JSON.parse(cleaned.slice(objStart, i + 1)))
              } catch {
                // Skip malformed partial object
              }
              objStart = -1
            }
          }
        }
        if (recovered.length > 0) {
          return { items: recovered, warnings: [] }
        }
      }
    }
    return null
  }
}

async function fetchWithAttemptTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function mergeParsedMenuResults(
  results: ParsedMenuResult[],
  engineFallback: ParsedMenuResult['parserEngine']
): ParsedMenuResult {
  const items: ParsedMenuItem[] = []
  const catSet = new Set<string>()
  const seen = new Set<string>()
  const warnings: string[] = []
  let parserEngine = engineFallback

  for (const res of results) {
    if (res.parserEngine) parserEngine = res.parserEngine
    for (const w of res.warnings || []) {
      if (w && !warnings.includes(w)) warnings.push(w)
    }
    for (const item of res.items || []) {
      const key = `${item.category.toLowerCase()}::${item.name.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      catSet.add(item.category)
      items.push(item)
    }
  }

  return {
    categories: Array.from(catSet),
    items,
    warnings,
    parserEngine,
  }
}

async function callVisionOrTextAI(params: {
  inlineFiles?: Array<{ mimeType: string; base64: string }>
  extractedText?: string
}): Promise<{ result: ParsedMenuResult | null; error?: string }> {
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim()
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim()
  const hasPdf = (params.inlineFiles || []).some((f) => f.mimeType === 'application/pdf')
  const attemptTimeoutMs = hasPdf ? 35_000 : 25_000
  let lastError: string | undefined
  let anyTimedOut = false

  if (geminiKey) {
    const parts: any[] = [{ text: AI_MENU_PROMPT }]
    if (params.extractedText) {
      parts.push({ text: `\n\nExtracted Menu Content:\n${params.extractedText.slice(0, 45000)}` })
    }
    for (const f of params.inlineFiles || []) {
      parts.push({
        inline_data: {
          mime_type: f.mimeType,
          data: f.base64,
        },
      })
    }

    // Verified active, low-latency Vision models in priority order (avoiding retired 2.0/2.5 404s and slow thinking defaults)
    const geminiModels: Array<{ id: string; disableThinking: boolean; timeoutMs: number }> = [
      { id: 'gemini-3.5-flash-lite', disableThinking: false, timeoutMs: hasPdf ? 30_000 : 20_000 },
      { id: 'gemini-flash-lite-latest', disableThinking: false, timeoutMs: hasPdf ? 30_000 : 20_000 },
      { id: 'gemini-3.5-flash', disableThinking: false, timeoutMs: hasPdf ? 35_000 : 25_000 },
      { id: 'gemini-3.8-flash', disableThinking: false, timeoutMs: hasPdf ? 30_000 : 20_000 },
      { id: 'gemini-3.1-flash-lite', disableThinking: false, timeoutMs: hasPdf ? 30_000 : 20_000 },
      { id: 'gemini-3-flash-preview', disableThinking: false, timeoutMs: 30_000 },
      { id: 'gemini-flash-latest', disableThinking: true, timeoutMs: 35_000 },
    ]

    for (const modelCfg of geminiModels) {
      let useThinkingBudgetZero = modelCfg.disableThinking
      const modelTimeoutMs = modelCfg.timeoutMs || attemptTimeoutMs
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const generationConfig: Record<string, any> = {
            temperature: 0.1,
            maxOutputTokens: 8192,
            responseMimeType: 'application/json',
          }
          if (useThinkingBudgetZero) {
            generationConfig.thinkingConfig = { thinkingBudget: 0 }
          }

          const res = await fetchWithAttemptTimeout(
            `https://generativelanguage.googleapis.com/v1beta/models/${modelCfg.id}:generateContent`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': geminiKey,
              },
              body: JSON.stringify({
                contents: [{ parts }],
                generationConfig,
              }),
            },
            modelTimeoutMs
          )

          if (res.ok) {
            const json = await res.json()
            const candidateParts: any[] = json?.candidates?.[0]?.content?.parts || []
            const textPart =
              candidateParts.find(
                (p) => !p?.thought && typeof p?.text === 'string' && p.text.trim()
              ) || candidateParts.find((p) => typeof p?.text === 'string' && p.text.trim())
            const text = textPart?.text || ''
            if (text) {
              const parsed = extractJsonObjectFromModelText(text)
              if (parsed) {
                const normalized = normalizeAiParsedPayload(parsed, 'gemini-vision')
                if (normalized.items.length > 0) {
                  return { result: normalized }
                }
                lastError = 'Gemini read the image but found 0 dishes with valid prices.'
              } else {
                lastError = 'Gemini returned an unreadable response format.'
              }
            } else {
              lastError = `Gemini (${modelCfg.id}) returned an empty response.`
            }
            break
          }

          const errBody = await res.text().catch(() => '')
          console.warn(`Gemini (${modelCfg.id}) menu parse error:`, res.status, errBody)

          if (
            res.status === 400 &&
            useThinkingBudgetZero &&
            /thinking/i.test(errBody)
          ) {
            useThinkingBudgetZero = false
            continue
          }

          try {
            const errJson = JSON.parse(errBody)
            lastError = errJson?.error?.message || `Gemini API error (${res.status})`
          } catch {
            lastError = `Gemini API error (${res.status})`
          }

          if (res.status === 401 || res.status === 403) {
            break
          }
          break
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            anyTimedOut = true
            console.warn(
              `Gemini (${modelCfg.id}) timed out after ${modelTimeoutMs}ms, trying next fallback...`
            )
            lastError = 'AI menu scan timed out. Please try a smaller or clearer image.'
          } else {
            console.warn(`Gemini (${modelCfg.id}) request failed:`, err?.message || err)
            lastError = err?.message || 'AI vision request failed.'
          }
          break
        }
      }

      if (lastError && /api key|permission|unauthorized|forbidden/i.test(lastError)) {
        break
      }
    }
  }

  if (openaiKey) {
    const imageFiles = (params.inlineFiles || []).filter((f) => f.mimeType.startsWith('image/'))
    if (imageFiles.length > 0 || params.extractedText) {
      try {
        const content: any[] = [{ type: 'text', text: AI_MENU_PROMPT }]
        if (params.extractedText) {
          content.push({
            type: 'text',
            text: `\n\nExtracted Menu Content:\n${params.extractedText.slice(0, 45000)}`,
          })
        }
        for (const img of imageFiles) {
          content.push({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
          })
        }

        const res = await fetchWithAttemptTimeout(
          'https://api.openai.com/v1/chat/completions',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${openaiKey}`,
            },
            body: JSON.stringify({
              model: 'gpt-4o-mini',
              temperature: 0.1,
              max_tokens: 4096,
              response_format: { type: 'json_object' },
              messages: [{ role: 'user', content }],
            }),
          },
          30_000
        )

        if (res.ok) {
          const json = await res.json()
          const text = json?.choices?.[0]?.message?.content || ''
          if (text) {
            const parsed = extractJsonObjectFromModelText(text)
            if (parsed) {
              const normalized = normalizeAiParsedPayload(parsed, 'openai-vision')
              if (normalized.items.length > 0) {
                return { result: normalized }
              }
            }
          }
        } else {
          const errBody = await res.text().catch(() => '')
          console.warn('OpenAI menu parse error:', res.status, errBody)
          lastError = lastError || `OpenAI API error (${res.status})`
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          anyTimedOut = true
          lastError = lastError || 'AI menu scan timed out. Please try a smaller or clearer image.'
        } else {
          console.warn('OpenAI menu parse failed:', err?.message || err)
          lastError = lastError || err?.message || 'AI vision request failed.'
        }
      }
    }
  }

  return {
    result: null,
    error:
      lastError ||
      (anyTimedOut
        ? 'AI menu scan timed out. Please try a smaller or clearer image.'
        : 'AI vision request failed.'),
  }
}

/**
 * Unified Menu Scanner & Parser:
 * Accepts photos (JPG/PNG/WEBP), PDFs, Word (.docx), CSV/TXT files, and/or pasted raw text.
 */
export async function parseMenuSources(params: {
  files?: UploadedMenuSource[]
  rawText?: string
}): Promise<ParsedMenuResult & { needsAiKey?: boolean }> {
  const files = params.files || []
  const textParts: string[] = []
  const visionFiles: Array<{ mimeType: string; base64: string }> = []
  const warnings: string[] = []

  if (params.rawText && params.rawText.trim()) {
    textParts.push(params.rawText.trim())
  }

  for (const file of files) {
    const ext = file.name.toLowerCase().split('.').pop() || ''
    const mime = (file.mimeType || '').toLowerCase()

    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'].includes(ext)) {
      visionFiles.push({
        mimeType: mime.startsWith('image/') ? mime : `image/${ext === 'jpg' ? 'jpeg' : ext}`,
        base64: file.buffer.toString('base64'),
      })
    } else if (
      ext === 'docx' ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      const docxText = extractTextFromDocxBuffer(file.buffer)
      if (docxText) {
        textParts.push(docxText)
      } else {
        warnings.push(`Could not read text from Word file "${file.name}".`)
      }
    } else if (ext === 'pdf' || mime === 'application/pdf') {
      const pdfText = extractTextFromPdfBuffer(file.buffer)
      if (pdfText.replace(/\s+/g, '').length >= 30) {
        textParts.push(pdfText)
      } else {
        // Scanned / image-based PDF -> pass to Vision AI (Gemini supports application/pdf natively)
        visionFiles.push({
          mimeType: 'application/pdf',
          base64: file.buffer.toString('base64'),
        })
      }
    } else if (['txt', 'csv', 'tsv', 'md'].includes(ext) || mime.startsWith('text/')) {
      textParts.push(file.buffer.toString('utf8'))
    } else {
      warnings.push(`Unsupported file type for "${file.name}". Use Image, PDF, Word (.docx), CSV, or TXT.`)
    }
  }

  const combinedText = textParts.join('\n').trim()
  const hasVisionKey = Boolean(
    process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.OPENAI_API_KEY
  )

  // 1. If we have images or scanned PDFs, use Vision AI first
  if (visionFiles.length > 0) {
    if (!hasVisionKey) {
      // If text was also extracted from other files, still parse that text and warn about images
      if (combinedText) {
        const textResult = parseMenuTextToCatalog(combinedText)
        return {
          ...textResult,
          warnings: [
            ...warnings,
            ...textResult.warnings,
            'Photo/Scanned PDF OCR requires GEMINI_API_KEY or OPENAI_API_KEY in .env. Only text/Word content was parsed.',
          ],
          needsAiKey: true,
        }
      }
      return {
        categories: [],
        items: [],
        warnings: [
          ...warnings,
          'Photo & scanned PDF OCR requires GEMINI_API_KEY or OPENAI_API_KEY in your server .env. Alternatively, upload a text PDF / Word (.docx) / CSV or paste the menu text below.',
        ],
        parserEngine: 'document-parser',
        needsAiKey: true,
      }
    }

    if (visionFiles.length <= 2) {
      const aiAttempt = await callVisionOrTextAI({
        inlineFiles: visionFiles,
        extractedText: combinedText || undefined,
      })
      if (aiAttempt.result && aiAttempt.result.items.length > 0) {
        return {
          ...aiAttempt.result,
          warnings: [...warnings, ...aiAttempt.result.warnings],
        }
      }
      warnings.push(
        aiAttempt.error ||
          'Could not extract dishes from the uploaded image/PDF. Please try a clearer photo or paste the menu text.'
      )
    } else {
      // Batch multi-page uploads (2 files per Vision call, up to 2 concurrent) to prevent single-request timeouts
      const chunks: Array<Array<{ mimeType: string; base64: string }>> = []
      for (let i = 0; i < visionFiles.length; i += 2) {
        chunks.push(visionFiles.slice(i, i + 2))
      }
      const batchResults: ParsedMenuResult[] = []
      let batchError: string | undefined
      for (let i = 0; i < chunks.length; i += 2) {
        const pair = chunks.slice(i, i + 2)
        const settled = await Promise.all(
          pair.map((chunk, offset) =>
            callVisionOrTextAI({
              inlineFiles: chunk,
              extractedText: i === 0 && offset === 0 ? combinedText || undefined : undefined,
            })
          )
        )
        for (const r of settled) {
          if (r.result && r.result.items.length > 0) {
            batchResults.push(r.result)
          } else if (r.error && !batchError) {
            batchError = r.error
          }
        }
      }
      if (batchResults.length > 0) {
        const merged = mergeParsedMenuResults(batchResults, 'gemini-vision')
        if (merged.items.length > 0) {
          return {
            ...merged,
            warnings: [...warnings, ...merged.warnings],
          }
        }
      }
      warnings.push(
        batchError ||
          'Could not extract dishes from the uploaded images/PDFs. Please try clearer photos or paste the menu text.'
      )
    }
  }

  // 2. For text-based PDF / DOCX / TXT / CSV / pasted text:
  if (combinedText) {
    // Fast deterministic parse first (0ms, works offline)
    const deterministic = parseMenuTextToCatalog(combinedText)

    // If deterministic parser got solid results, or no AI key, return it;
    // otherwise try AI text structuring if key is available.
    if (deterministic.items.length >= 2 || !hasVisionKey) {
      return {
        ...deterministic,
        warnings: [...warnings, ...deterministic.warnings],
      }
    }

    const aiTextAttempt = await callVisionOrTextAI({ extractedText: combinedText })
    if (aiTextAttempt.result && aiTextAttempt.result.items.length > 0) {
      return {
        ...aiTextAttempt.result,
        warnings: [...warnings, ...aiTextAttempt.result.warnings],
        extractedTextPreview: combinedText.slice(0, 600),
      }
    }

    return {
      ...deterministic,
      warnings: [...warnings, ...deterministic.warnings],
    }
  }

  return {
    categories: [],
    items: [],
    warnings: warnings.length > 0 ? warnings : ['No menu files or text provided to scan.'],
    parserEngine: 'document-parser',
  }
}

