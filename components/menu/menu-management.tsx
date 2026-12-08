'use client'

import { useState, useEffect, useCallback, useRef, useMemo, memo } from 'react'
import {
  Search,
  Plus,
  Edit2,
  Trash2,
  ToggleLeft,
  ToggleRight,
  Clock,
  UtensilsCrossed,
  Loader2,
  AlertCircle,
  FolderPlus,
  Flame,
  CheckCircle2,
  QrCode,
  ExternalLink,
  ChefHat,
  Image as ImageIcon,
  Upload,
  X,
  Store,
  Camera,
  ScanLine,
  FileText,
  Sparkles,
  Check,
  RefreshCw,
  Eye,
  Leaf,
  PackageCheck,
  PackageX,
} from 'lucide-react'
import { TableQRGenerator } from '@/components/tables/table-qr-generator'
import { useAuthContext } from '@/hooks/useAuthContext'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

export interface RecipeRow {
  ingredientName: string
  quantity: string
  unit: string
  inventoryItemId?: string
  rawMaterialId?: string
  sku?: string
}

export interface RecipeIngredientPayload {
  ingredientName: string
  quantity: number
  unit: string
  inventoryItemId?: string
  rawMaterialId?: string
  sku?: string
}

export interface MenuItem {
  id: string
  name: string
  description: string
  categoryId: string
  restaurantId?: string
  category: string
  price: number
  costPrice?: number
  image?: string
  isVeg: boolean
  isVegan?: boolean
  isSpicy?: boolean
  spiceLevel?: number
  isAvailable: boolean
  missingIngredients?: string[]
  maxServings?: number | null
  prepTime: number
  allergens?: string
  variants?: Array<{ id: string; name: string; price: number }>
  rating?: number
  tags?: string[]
  recipe?: RecipeIngredientPayload[]
}

export interface MenuCategory {
  id: string
  name: string
  description?: string
  displayOrder: number
  itemCount?: number
}

// High-res curated production-ready dish photo presets for instant 1-click selection
const CURATED_FOOD_PHOTOS = [
  {
    name: 'Paneer Tikka',
    url: 'https://images.unsplash.com/photo-1599488615731-7e5c2823ff28?auto=format&fit=crop&w=600&q=80',
  },
  {
    name: 'Masala Dosa',
    url: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?auto=format&fit=crop&w=600&q=80',
  },
  {
    name: 'Biryani',
    url: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=600&q=80',
  },
  {
    name: 'Butter Chicken',
    url: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=600&q=80',
  },
  {
    name: 'Pizza Margherita',
    url: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=600&q=80',
  },
  {
    name: 'Burger & Fries',
    url: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=600&q=80',
  },
  {
    name: 'Gulab Jamun',
    url: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=600&q=80',
  },
]

export interface ScannedMenuVariant {
  name: string
  price: number
}

export interface ScannedMenuDraftItem {
  _rowId: string
  selected: boolean
  name: string
  category: string
  price: string
  description: string
  isVeg: boolean
  isSpicy: boolean
  prepTime: string
  variants?: ScannedMenuVariant[]
}

export interface MenuScanImportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  restaurants: Array<{ id: string; name: string; cuisineType?: string | null }>
  defaultRestaurantId?: string
  isSuperAdmin?: boolean
  onImported?: (result: {
    restaurantId: string
    restaurantName: string
    createdCount: number
    updatedCount: number
    skippedCount: number
    categoriesCreatedCount: number
    message: string
  }) => void
}

export function MenuScanImportDialog({
  open,
  onOpenChange,
  restaurants,
  defaultRestaurantId,
  isSuperAdmin = false,
  onImported,
}: MenuScanImportDialogProps) {
  const [step, setStep] = useState<'upload' | 'review'>('upload')
  const [targetRestaurantId, setTargetRestaurantId] = useState('')
  const [files, setFiles] = useState<Array<{ id: string; file: File; previewUrl?: string }>>([])
  const [rawText, setRawText] = useState('')
  const [showPasteBox, setShowPasteBox] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [importing, setImporting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [draftId, setDraftId] = useState<string | null>(null)
  const [rows, setRows] = useState<ScannedMenuDraftItem[]>([])

  // Live Camera capture state
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const mobileCameraInputRef = useRef<HTMLInputElement>(null)

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
    setCameraActive(false)
  }, [])

  // Sync default restaurant and clean up on close
  useEffect(() => {
    if (open) {
      setTargetRestaurantId((prev) => {
        if (defaultRestaurantId && defaultRestaurantId !== '__new__') return defaultRestaurantId
        if (prev && restaurants.some((r) => r.id === prev)) return prev
        return restaurants[0]?.id || ''
      })
    } else {
      stopCamera()
    }
  }, [open, defaultRestaurantId, restaurants, stopCamera])

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      stopCamera()
    }
  }, [stopCamera])

  const resetScanner = () => {
    files.forEach((f) => {
      if (f.previewUrl) URL.revokeObjectURL(f.previewUrl)
    })
    setFiles([])
    setRawText('')
    setShowPasteBox(false)
    setRows([])
    setDraftId(null)
    setWarnings([])
    setErrorMsg(null)
    setCameraError(null)
    setStep('upload')
    stopCamera()
  }

  const addSelectedFiles = (incoming: FileList | File[] | null) => {
    if (!incoming) return
    const list = Array.from(incoming)
    setErrorMsg(null)
    setFiles((prev) => {
      const remainingSlots = Math.max(0, 10 - prev.length)
      const next = list.slice(0, remainingSlots).map((file) => ({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
      }))
      return [...prev, ...next]
    })
  }

  const removeQueuedFile = (id: string) => {
    setFiles((prev) => {
      const target = prev.find((f) => f.id === id)
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((f) => f.id !== id)
    })
  }

  const startLiveCamera = async () => {
    setCameraError(null)
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      mobileCameraInputRef.current?.click()
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      streamRef.current = stream
      setCameraActive(true)
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          videoRef.current.play().catch(() => {})
        }
      }, 60)
    } catch {
      setCameraError('Camera access blocked or unavailable. Use "Upload Photo / File" or mobile capture.')
      mobileCameraInputRef.current?.click()
    }
  }

  const optimizeMenuImageFile = async (file: File): Promise<File> => {
    const ext = file.name.toLowerCase().split('.').pop() || ''
    const isImage =
      file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'bmp'].includes(ext)
    if (!isImage || file.type === 'image/svg+xml') return file

    const MAX_DIM = 1600
    const TARGET_BYTES = 350 * 1024

    try {
      let width = 0
      let height = 0
      let drawSource: CanvasImageSource | null = null
      let cleanup: (() => void) | null = null

      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(file)
        width = bitmap.width
        height = bitmap.height
        drawSource = bitmap
        cleanup = () => bitmap.close()
      } else {
        const objectUrl = URL.createObjectURL(file)
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image()
          el.onload = () => resolve(el)
          el.onerror = reject
          el.src = objectUrl
        })
        width = img.naturalWidth || img.width
        height = img.naturalHeight || img.height
        drawSource = img
        cleanup = () => URL.revokeObjectURL(objectUrl)
      }

      if (!width || !height || !drawSource) {
        cleanup?.()
        return file
      }

      const longest = Math.max(width, height)
      if (longest <= MAX_DIM && file.size <= TARGET_BYTES) {
        cleanup?.()
        return file
      }

      const scale = longest > MAX_DIM ? MAX_DIM / longest : 1
      const targetW = Math.max(1, Math.round(width * scale))
      const targetH = Math.max(1, Math.round(height * scale))

      const canvas = document.createElement('canvas')
      canvas.width = targetW
      canvas.height = targetH
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        cleanup?.()
        return file
      }
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, targetW, targetH)
      ctx.drawImage(drawSource, 0, 0, targetW, targetH)
      cleanup?.()

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.84)
      )
      if (!blob || blob.size >= file.size) {
        return file
      }

      const baseName = file.name.replace(/\.[^.]+$/, '') || 'menu-photo'
      return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' })
    } catch {
      return file
    }
  }

  const captureCameraPage = () => {
    const video = videoRef.current
    if (!video || !video.videoWidth || !video.videoHeight) return
    const MAX_DIM = 1600
    const longest = Math.max(video.videoWidth, video.videoHeight)
    const scale = longest > MAX_DIM ? MAX_DIM / longest : 1
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    canvas.toBlob(
      (blob) => {
        if (!blob) return
        const pageNum = files.length + 1
        const captured = new File([blob], `menu_photo_page_${pageNum}.jpg`, { type: 'image/jpeg' })
        addSelectedFiles([captured])
      },
      'image/jpeg',
      0.85
    )
  }

  const handleScanAndParse = async () => {
    if (files.length === 0 && !rawText.trim()) {
      setErrorMsg('Please click a menu photo, upload a PDF/Word/Image file, or paste menu text.')
      return
    }

    setScanning(true)
    setErrorMsg(null)
    setWarnings([])
    stopCamera()

    const clientController = new AbortController()
    const clientTimer = setTimeout(() => clientController.abort(), 120_000)

    try {
      const optimizedFiles = await Promise.all(
        files.map((item) => optimizeMenuImageFile(item.file))
      )
      const formData = new FormData()
      if (targetRestaurantId) formData.append('restaurantId', targetRestaurantId)
      if (rawText.trim()) formData.append('rawText', rawText.trim())
      for (const file of optimizedFiles) {
        formData.append('files', file)
      }

      const res = await fetch('/api/menu/items', {
        method: 'PUT',
        body: formData,
        signal: clientController.signal,
      })
      const json = await res.json()

      if (!res.ok || !json.success) {
        if (json?.code === 'AI_VISION_KEY_REQUIRED') {
          setShowPasteBox(true)
        }
        setErrorMsg(json?.message || 'Failed to parse menu.')
        return
      }

      const parsedItems: any[] = Array.isArray(json.data?.items) ? json.data.items : []
      if (parsedItems.length === 0) {
        setWarnings(json.data?.warnings || [])
        setShowPasteBox(true)
        setErrorMsg(
          json.data?.warnings?.[0] ||
            'No dishes detected automatically. Try a clearer photo, a text PDF/Word doc, or paste menu lines.'
        )
        return
      }

      setDraftId(json.data?.draftId || null)
      setWarnings(Array.isArray(json.data?.warnings) ? json.data.warnings : [])
      setRows(
        parsedItems.map((item, idx) => ({
          _rowId: `scan_${idx}_${Date.now()}`,
          selected: true,
          name: String(item.name || ''),
          category: String(item.category || 'Main Course'),
          price: String(item.price ?? ''),
          description: String(item.description || ''),
          isVeg: item.isVeg !== false,
          isSpicy: Boolean(item.isSpicy),
          prepTime: String(item.prepTime || 15),
          variants: Array.isArray(item.variants) ? item.variants : undefined,
        }))
      )
      setStep('review')
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setErrorMsg('Menu scan request took too long. Please try scanning 1–2 pages at a time.')
      } else {
        setErrorMsg(err?.message || 'Network error while scanning menu.')
      }
    } finally {
      clearTimeout(clientTimer)
      setScanning(false)
    }
  }

  const selectedRows = useMemo(
    () => rows.filter((r) => r.selected && r.name.trim() && Number(r.price) > 0),
    [rows]
  )

  const detectedCategories = useMemo(
    () => Array.from(new Set(rows.map((r) => r.category.trim()).filter(Boolean))),
    [rows]
  )

  const handleBulkImport = async () => {
    if (selectedRows.length === 0) {
      setErrorMsg('Select at least one valid dish with a name and price.')
      return
    }

    setImporting(true)
    setErrorMsg(null)
    try {
      const res = await fetch('/api/menu/items', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId: targetRestaurantId || restaurants[0]?.id,
          draftId,
          duplicateMode: 'skip',
          items: selectedRows.map((r) => ({
            name: r.name.trim(),
            category: r.category.trim() || 'Main Course',
            price: Number(r.price),
            description: r.description.trim(),
            isVeg: r.isVeg,
            isSpicy: r.isSpicy,
            prepTime: Number(r.prepTime) || 15,
            variants: r.variants,
          })),
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setErrorMsg(json?.message || 'Failed to import dishes into catalog.')
        return
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('rms:menu-imported', { detail: json.data }))
      }
      onImported?.({
        restaurantId: json.data.restaurantId,
        restaurantName: json.data.restaurantName,
        createdCount: json.data.createdCount,
        updatedCount: json.data.updatedCount,
        skippedCount: json.data.skippedCount,
        categoriesCreatedCount: json.data.categoriesCreatedCount,
        message: json.message,
      })
      resetScanner()
      onOpenChange(false)
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save imported menu.')
    } finally {
      setImporting(false)
    }
  }

  const updateRow = (rowId: string, patch: Partial<ScannedMenuDraftItem>) => {
    setRows((prev) => prev.map((r) => (r._rowId === rowId ? { ...r, ...patch } : r)))
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) stopCamera()
        onOpenChange(next)
      }}
    >
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-2xl sm:max-w-4xl max-h-[92dvh] flex flex-col gap-0 overflow-hidden p-0 rounded-2xl">
        <DialogHeader className="px-5 py-4 border-b bg-gradient-to-r from-orange-500/[0.08] via-amber-500/[0.04] to-transparent shrink-0">
          <div className="flex items-center justify-between gap-3 pr-6">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-tr from-orange-500 to-amber-500 text-white shadow-sm shrink-0">
                <ScanLine className="size-5" />
              </div>
              <div>
                <DialogTitle className="text-base sm:text-lg font-bold">
                  {step === 'upload' ? 'Scan & Digitize Existing Menu' : 'Review & Import Parsed Menu'}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  {step === 'upload'
                    ? 'Click menu photos or upload PDF, Word (.docx), CSV, or images to auto-populate your catalog.'
                    : `${selectedRows.length} of ${rows.length} dishes selected across ${detectedCategories.length} categories.`}
                </DialogDescription>
              </div>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Target Restaurant Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/20 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Store className="size-4 text-orange-500 shrink-0" />
              <span>Target Restaurant:</span>
            </div>
            {isSuperAdmin && restaurants.length > 0 ? (
              <select
                value={targetRestaurantId}
                onChange={(e) => setTargetRestaurantId(e.target.value)}
                disabled={scanning || importing}
                aria-label="Target restaurant for menu import"
                className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs font-medium min-w-[210px]"
              >
                {restaurants.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.cuisineType ? ` (${r.cuisineType})` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <Badge variant="secondary" className="text-xs font-semibold w-fit">
                {restaurants.find((r) => r.id === targetRestaurantId)?.name ||
                  restaurants[0]?.name ||
                  'Your Restaurant'}
              </Badge>
            )}
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive">
              <AlertCircle className="size-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {warnings.length > 0 && step === 'review' && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
              <AlertCircle className="size-4 shrink-0 mt-0.5" />
              <span>{warnings.join(' ')}</span>
            </div>
          )}

          {step === 'upload' ? (
            <div className="space-y-4">
              {/* Hidden file inputs */}
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                accept="image/*,.pdf,.docx,.txt,.csv,.tsv"
                onChange={(e) => {
                  addSelectedFiles(e.target.files)
                  e.target.value = ''
                }}
                className="hidden"
              />
              <input
                ref={mobileCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  addSelectedFiles(e.target.files)
                  e.target.value = ''
                }}
                className="hidden"
              />

              {/* Action Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={cameraActive ? captureCameraPage : startLiveCamera}
                  className="flex items-center gap-3 rounded-xl border-2 border-dashed border-orange-500/40 bg-orange-500/[0.04] hover:bg-orange-500/[0.08] p-4 text-left transition-colors cursor-pointer"
                >
                  <div className="flex size-11 items-center justify-center rounded-xl bg-orange-500/15 text-orange-600 dark:text-orange-400 shrink-0">
                    <Camera className="size-5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-foreground">
                      {cameraActive ? 'Snap Menu Page' : 'Click Menu Photo (Camera)'}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Capture 1 or multiple printed menu pages directly
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="flex items-center gap-3 rounded-xl border-2 border-dashed border-border hover:border-primary/50 bg-muted/20 hover:bg-muted/40 p-4 text-left transition-colors cursor-pointer"
                >
                  <div className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
                    <Upload className="size-5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-foreground">Upload PDF / Word / Image</p>
                    <p className="text-[11px] text-muted-foreground">
                      Supports .jpg, .png, .pdf, .docx, .csv, .txt (up to 10 files)
                    </p>
                  </div>
                </button>
              </div>

              {/* Live Camera Viewport */}
              {cameraActive && (
                <div className="rounded-xl border border-border overflow-hidden bg-black relative">
                  <video ref={videoRef} playsInline muted className="w-full max-h-64 object-cover" />
                  <div className="flex items-center justify-between gap-2 p-2.5 bg-background/95 border-t">
                    <span className="text-xs text-muted-foreground">
                      Point camera at menu page & click Capture ({files.length} captured)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={stopCamera} className="h-8 text-xs">
                        Close Camera
                      </Button>
                      <Button type="button" size="sm" onClick={captureCameraPage} className="h-8 text-xs gap-1.5">
                        <Camera className="size-3.5" /> Capture Page
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {cameraError && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">{cameraError}</p>
              )}

              {/* Queued Files */}
              {files.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold">Queued Menu Files ({files.length}/10)</Label>
                    <button
                      type="button"
                      onClick={() => setFiles([])}
                      className="text-[11px] text-muted-foreground hover:text-destructive cursor-pointer"
                    >
                      Clear all
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {files.map((entry) => (
                      <div
                        key={entry.id}
                        className="relative group rounded-xl border border-border bg-muted/20 p-2 flex flex-col gap-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => removeQueuedFile(entry.id)}
                          aria-label={`Remove ${entry.file.name}`}
                          className="absolute -top-1.5 -right-1.5 size-5 rounded-full bg-destructive text-white flex items-center justify-center shadow-sm cursor-pointer"
                        >
                          <X className="size-3" />
                        </button>
                        {entry.previewUrl ? (
                          <img
                            src={entry.previewUrl}
                            alt={entry.file.name}
                            className="h-20 w-full object-cover rounded-lg border border-border/60"
                          />
                        ) : (
                          <div className="h-20 w-full rounded-lg bg-background border border-border/60 flex flex-col items-center justify-center text-muted-foreground gap-1">
                            <FileText className="size-6 text-orange-500" />
                            <span className="text-[10px] uppercase font-mono">
                              {entry.file.name.split('.').pop() || 'DOC'}
                            </span>
                          </div>
                        )}
                        <span className="text-[11px] font-medium truncate">{entry.file.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Paste Raw Text Toggle */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowPasteBox((v) => !v)}
                  className="text-xs font-medium text-primary hover:underline cursor-pointer"
                >
                  {showPasteBox ? '− Hide text paste box' : '+ Or paste menu text / WhatsApp menu directly'}
                </button>
                {showPasteBox && (
                  <Textarea
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    rows={6}
                    placeholder={`Starters:\nPaneer Tikka - 260\nChicken Tandoori 240 / 440\n\nMain Course:\nDal Makhani - 240\nButter Chicken - 360`}
                    className="text-xs font-mono"
                  />
                )}
              </div>
            </div>
          ) : (
            /* STEP 2: EDITABLE PREVIEW TABLE */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1"
                    onClick={() => {
                      const allSelected = rows.every((r) => r.selected)
                      setRows((prev) => prev.map((r) => ({ ...r, selected: !allSelected })))
                    }}
                  >
                    <Check className="size-3.5" />
                    {rows.every((r) => r.selected) ? 'Deselect All' : 'Select All'}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1"
                    onClick={() =>
                      setRows((prev) => [
                        {
                          _rowId: `manual_${Date.now()}`,
                          selected: true,
                          name: '',
                          category: detectedCategories[0] || 'Main Course',
                          price: '150',
                          description: '',
                          isVeg: true,
                          isSpicy: false,
                          prepTime: '15',
                        },
                        ...prev,
                      ])
                    }
                  >
                    <Plus className="size-3.5" /> Add Row
                  </Button>
                </div>
              </div>

              <datalist id="scanned-menu-categories">
                {detectedCategories.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>

              <div className="rounded-xl border border-border overflow-hidden">
                <div className="grid grid-cols-12 items-center gap-2 px-3 py-2 bg-muted/60 border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <div className="col-span-1 text-center">Select</div>
                  <div className="col-span-3">Category</div>
                  <div className="col-span-4">Dish Name</div>
                  <div className="col-span-2">Price (₹)</div>
                  <div className="col-span-2 text-right">Veg · Spicy · Del</div>
                </div>
                <div className="max-h-[45dvh] overflow-y-auto divide-y divide-border/60">
                  {rows.map((row) => (
                    <div
                      key={row._rowId}
                      className={cn(
                        'grid grid-cols-12 items-center gap-2 px-3 py-2 text-xs',
                        !row.selected && 'opacity-50 bg-muted/20'
                      )}
                    >
                      <div className="col-span-1 flex items-center justify-center">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) => updateRow(row._rowId, { selected: e.target.checked })}
                          className="size-4 accent-orange-500 cursor-pointer"
                        />
                      </div>
                      <div className="col-span-3">
                        <Input
                          value={row.category}
                          list="scanned-menu-categories"
                          onChange={(e) => updateRow(row._rowId, { category: e.target.value })}
                          placeholder="Category"
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="col-span-4 space-y-0.5">
                        <Input
                          value={row.name}
                          onChange={(e) => updateRow(row._rowId, { name: e.target.value })}
                          placeholder="Dish Name"
                          className="h-8 text-xs font-medium"
                        />
                        {row.variants && row.variants.length > 0 && (
                          <p className="text-[10px] text-muted-foreground truncate px-1">
                            Variants: {row.variants.map((v) => `${v.name} ₹${v.price}`).join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="col-span-2">
                        <Input
                          type="number"
                          min="1"
                          step="0.01"
                          value={row.price}
                          onChange={(e) => updateRow(row._rowId, { price: e.target.value })}
                          placeholder="₹"
                          className="h-8 text-xs font-mono"
                        />
                      </div>
                      <div className="col-span-2 flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => updateRow(row._rowId, { isVeg: !row.isVeg })}
                          title={row.isVeg ? 'Veg (click to toggle)' : 'Non-Veg (click to toggle)'}
                          className={cn(
                            'size-7 rounded-md border flex items-center justify-center cursor-pointer',
                            row.isVeg ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-red-500/50 bg-red-500/10'
                          )}
                        >
                          <span
                            className={cn(
                              'size-2.5 rounded-full',
                              row.isVeg ? 'bg-emerald-500' : 'bg-red-500'
                            )}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateRow(row._rowId, { isSpicy: !row.isSpicy })}
                          title="Toggle Spicy"
                          className={cn(
                            'size-7 rounded-md border flex items-center justify-center cursor-pointer',
                            row.isSpicy
                              ? 'border-orange-500/50 bg-orange-500/15 text-orange-600'
                              : 'border-border text-muted-foreground'
                          )}
                        >
                          <Flame className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRows((prev) => prev.filter((r) => r._rowId !== row._rowId))}
                          title="Remove row"
                          className="size-7 rounded-md border border-border flex items-center justify-center text-muted-foreground hover:text-destructive cursor-pointer"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 px-5 py-3.5 border-t bg-muted/30 shrink-0 flex-col-reverse sm:flex-row sm:justify-between gap-2">
          {step === 'upload' ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                disabled={scanning}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleScanAndParse}
                disabled={scanning || (files.length === 0 && !rawText.trim())}
                className="gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white"
              >
                {scanning ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Scanning...
                  </>
                ) : (
                  <>
                    <Sparkles className="size-3.5" />
                    Scan & Extract Items
                  </>
                )}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setStep('upload')}
                disabled={importing}
                className="gap-1.5"
              >
                <RefreshCw className="size-3.5" />
                Back / Re-Scan
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleBulkImport}
                disabled={importing || selectedRows.length === 0}
                className="gap-1.5 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white"
              >
                {importing ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Importing to Catalog...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="size-3.5" />
                    Import {selectedRows.length} Items to Catalog
                  </>
                )}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type ChefAvailabilityFilter = 'all' | 'available' | 'out_of_stock'

const CHEF_PREP_PRESETS = [5, 10, 15, 20, 30, 45] as const

interface ChefDishRowProps {
  item: MenuItem
  isEditingPrep: boolean
  editingPrepValue: string
  savingPrep: boolean
  onEditingPrepValueChange: (val: string) => void
  onStartPrepEdit: (item: MenuItem) => void
  onSavePrepEdit: (item: MenuItem) => void
  onCancelPrepEdit: () => void
  onToggleAvailability: (item: MenuItem) => void
  onOpenDetails: (itemId: string) => void
}

const ChefDishRow = memo(function ChefDishRow({
  item,
  isEditingPrep,
  editingPrepValue,
  savingPrep,
  onEditingPrepValueChange,
  onStartPrepEdit,
  onSavePrepEdit,
  onCancelPrepEdit,
  onToggleAvailability,
  onOpenDetails,
}: ChefDishRowProps) {
  return (
    <div
      className={cn(
        'flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 px-4 py-3.5 hover:bg-muted/30 transition-colors',
        !item.isAvailable && 'bg-muted/15'
      )}
    >
      {/* Left: Dietary Dot + Thumbnail + Name / Description */}
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div
          className={cn(
            'flex size-4 shrink-0 items-center justify-center rounded-sm border-2',
            item.isVeg ? 'border-success' : 'border-destructive'
          )}
          title={item.isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
        >
          <div
            className={cn(
              'size-2 rounded-full',
              item.isVeg ? 'bg-success' : 'bg-destructive'
            )}
          />
        </div>

        {item.image && (
          <div className="size-10 rounded-lg overflow-hidden shrink-0 border border-border/80 bg-muted/40 hidden sm:block">
            <img
              src={item.image}
              alt={item.name}
              referrerPolicy="no-referrer"
              loading="lazy"
              className={cn('size-full object-cover', !item.isAvailable && 'grayscale opacity-70')}
              onError={(e) => {
                ;(e.currentTarget as HTMLElement).style.display = 'none'
              }}
            />
          </div>
        )}

        <button
          type="button"
          onClick={() => onOpenDetails(item.id)}
          className="flex-1 min-w-0 text-left cursor-pointer group/title"
        >
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={cn(
                'text-sm font-semibold truncate group-hover/title:text-primary transition-colors',
                !item.isAvailable ? 'text-muted-foreground' : 'text-foreground'
              )}
            >
              {item.name}
            </span>
            {item.isSpicy && (
              <Badge
                variant="outline"
                className="text-[10px] h-4 px-1 text-destructive border-destructive/30 gap-0.5"
              >
                <Flame className="size-2.5" />
                Spicy
              </Badge>
            )}
            {!item.isAvailable && (
              <Badge
                variant="secondary"
                className="text-[10px] h-4 px-1.5 py-0 text-destructive bg-destructive/10 border border-destructive/20"
              >
                {item.missingIngredients && item.missingIngredients.length > 0
                  ? `Out of stock (${item.missingIngredients.slice(0, 2).join(', ')})`
                  : 'Out of Stock'}
              </Badge>
            )}
            {item.isAvailable &&
              item.maxServings !== null &&
              item.maxServings !== undefined &&
              item.maxServings <= 5 && (
                <Badge
                  variant="outline"
                  className="text-[10px] h-4 px-1.5 py-0 text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10"
                >
                  Only {item.maxServings} left
                </Badge>
              )}
          </div>
          {item.description && (
            <p className="text-xs text-muted-foreground truncate mt-0.5">{item.description}</p>
          )}
        </button>
      </div>

      {/* Right: Category, Price (read-only), Prep Time Editor, Availability Switch, View Details */}
      <div className="flex items-center justify-between sm:justify-end gap-2.5 sm:gap-3 flex-wrap shrink-0">
        <Badge variant="outline" className="text-xs capitalize">
          {item.category}
        </Badge>

        <span className="text-sm font-bold text-foreground font-mono min-w-[54px] text-right">
          ₹{item.price}
        </span>

        {/* Prep Time inline editor / trigger */}
        {isEditingPrep ? (
          <div className="flex items-center gap-1 rounded-lg border border-primary/40 bg-background px-1.5 py-0.5 shadow-xs">
            <Clock className="size-3.5 text-primary shrink-0" />
            <Input
              type="number"
              min={1}
              max={480}
              value={editingPrepValue}
              onChange={(e) => onEditingPrepValueChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  onSavePrepEdit(item)
                } else if (e.key === 'Escape') {
                  onCancelPrepEdit()
                }
              }}
              autoFocus
              aria-label={`Preparation time in minutes for ${item.name}`}
              className="h-6 w-14 px-1.5 text-xs font-mono text-center border-0 focus-visible:ring-0"
            />
            <span className="text-[11px] text-muted-foreground pr-0.5">m</span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              disabled={savingPrep}
              onClick={() => onSavePrepEdit(item)}
              className="size-6 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-500/10 cursor-pointer"
              title="Save prep time"
            >
              {savingPrep ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3.5" />}
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              disabled={savingPrep}
              onClick={onCancelPrepEdit}
              className="size-6 text-muted-foreground hover:text-destructive cursor-pointer"
              title="Cancel"
            >
              <X className="size-3.5" />
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onStartPrepEdit(item)}
            className="h-8 px-2.5 text-xs font-medium gap-1.5 cursor-pointer border-border/70 hover:border-primary/50"
            title="Click to update preparation time"
          >
            <Clock className="size-3.5 text-amber-500" />
            <span className="font-mono">{item.prepTime}m</span>
            <Edit2 className="size-3 text-muted-foreground" />
          </Button>
        )}

        {/* Available / Out of Stock Toggle */}
        <button
          type="button"
          role="switch"
          aria-checked={item.isAvailable}
          onClick={() => onToggleAvailability(item)}
          title={item.isAvailable ? 'Mark Out of Stock' : 'Mark Available'}
          className={cn(
            'inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer shrink-0',
            item.isAvailable
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
              : 'border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20'
          )}
        >
          {item.isAvailable ? (
            <>
              <ToggleRight className="size-4" />
              <span>Available</span>
            </>
          ) : (
            <>
              <ToggleLeft className="size-4" />
              <span>Out of Stock</span>
            </>
          )}
        </button>

        {/* View Details & Ingredients */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onOpenDetails(item.id)}
          className="h-8 px-2.5 text-xs font-medium gap-1.5 border border-border/60 hover:border-primary/40 hover:text-primary cursor-pointer"
          title="View dish details & ingredients"
        >
          <Eye className="size-3.5" />
          <span className="hidden md:inline">Details</span>
        </Button>
      </div>
    </div>
  )
})

function ChefMenuView({ defaultRestaurantName }: { defaultRestaurantName?: string }) {
  const [items, setItems] = useState<MenuItem[]>([])
  const [categories, setCategories] = useState<MenuCategory[]>([])
  const [restaurantName, setRestaurantName] = useState(defaultRestaurantName || '')
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [availabilityFilter, setAvailabilityFilter] = useState<ChefAvailabilityFilter>('all')
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  )

  // Inline prep time editor state
  const [editingPrepId, setEditingPrepId] = useState<string | null>(null)
  const [editingPrepValue, setEditingPrepValue] = useState('')
  const [savingPrep, setSavingPrep] = useState(false)

  // Dish Details & Ingredients modal state (ID-driven so updates stay 100% reactive)
  const [detailItemId, setDetailItemId] = useState<string | null>(null)
  const [modalPrepValue, setModalPrepValue] = useState('')
  const [savingModalPrep, setSavingModalPrep] = useState(false)

  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showFeedback = useCallback((type: 'success' | 'error', message: string) => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    setFeedback({ type, message })
    feedbackTimerRef.current = setTimeout(() => setFeedback(null), 3200)
  }, [])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  const loadChefMenu = useCallback(async (showLoading = true) => {
    try {
      if (showLoading) setLoading(true)
      const [catRes, itemsRes] = await Promise.all([
        fetch('/api/menu/categories', { cache: 'no-store' }),
        fetch('/api/menu/items?includeRecipe=true', { cache: 'no-store' }),
      ])
      const [catJson, itemsJson] = await Promise.all([catRes.json(), itemsRes.json()])

      if (catJson.success && Array.isArray(catJson.data)) {
        setCategories(
          catJson.data.filter((c: any) => (c.name || '').toLowerCase().trim() !== 'inventory')
        )
      }

      if (itemsJson.success && Array.isArray(itemsJson.data)) {
        const cleanItems = itemsJson.data.filter(
          (item: any) =>
            (item.category || '').toLowerCase().trim() !== 'inventory' &&
            !/^sku:\s*[^\s|]+\s*\|/i.test(item.description || '')
        )
        setItems(cleanItems)
        if (itemsJson.meta?.restaurantName) {
          setRestaurantName(itemsJson.meta.restaurantName)
        }
      } else {
        setItems([])
      }
    } catch (err) {
      console.error('Failed to load chef menu:', err)
      showFeedback('error', 'Failed to load restaurant menu.')
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [showFeedback])

  useEffect(() => {
    loadChefMenu(true)
  }, [loadChefMenu])

  const detailItem = useMemo(
    () => (detailItemId ? items.find((i) => i.id === detailItemId) || null : null),
    [items, detailItemId]
  )

  useEffect(() => {
    if (detailItem) {
      setModalPrepValue(String(detailItem.prepTime || 15))
    }
  }, [detailItem?.id, detailItem?.prepTime])

  // Single-pass O(N) summary & category counts
  const { totalCount, availableCount, outOfStockCount, categoryCounts } = useMemo(() => {
    let available = 0
    let outOfStock = 0
    const byCatId = new Map<string, number>()
    const byCatName = new Map<string, number>()

    for (const item of items) {
      if (item.isAvailable) available++
      else outOfStock++

      if (item.categoryId) {
        byCatId.set(item.categoryId, (byCatId.get(item.categoryId) || 0) + 1)
      }
      const catKey = (item.category || '').toLowerCase()
      if (catKey) {
        byCatName.set(catKey, (byCatName.get(catKey) || 0) + 1)
      }
    }

    const catMap = new Map<string, number>()
    for (const cat of categories) {
      const cId = byCatId.get(cat.id) || 0
      const cName = byCatName.get(cat.name.toLowerCase()) || 0
      catMap.set(cat.id, Math.max(cId, cName))
    }

    return {
      totalCount: items.length,
      availableCount: available,
      outOfStockCount: outOfStock,
      categoryCounts: catMap,
    }
  }, [items, categories])

  // Filtered dishes (availability filter + category tab + search across dish/category/ingredients)
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    const selectedCatLower = selectedCategory.toLowerCase()

    return items.filter((item) => {
      if (availabilityFilter === 'available' && !item.isAvailable) return false
      if (availabilityFilter === 'out_of_stock' && item.isAvailable) return false

      const matchCat =
        selectedCategory === 'all' ||
        item.categoryId === selectedCategory ||
        item.category.toLowerCase() === selectedCatLower
      if (!matchCat) return false

      if (!q) return true

      const ingredientMatch =
        Array.isArray(item.recipe) &&
        item.recipe.some((ing) => ing.ingredientName.toLowerCase().includes(q))

      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        ingredientMatch
      )
    })
  }, [items, availabilityFilter, selectedCategory, search])

  const handleToggleAvailability = useCallback(
    async (item: MenuItem) => {
      const nextStatus = !item.isAvailable
      setItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, isAvailable: nextStatus } : i))
      )

      try {
        const res = await fetch(`/api/menu/items/${item.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isAvailable: nextStatus }),
        })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.success) {
          throw new Error(json?.message || 'Failed to update availability')
        }
        showFeedback(
          'success',
          `"${item.name}" marked as ${nextStatus ? 'Available' : 'Out of Stock'}.`
        )
      } catch (err: any) {
        setItems((prev) =>
          prev.map((i) => (i.id === item.id ? { ...i, isAvailable: item.isAvailable } : i))
        )
        showFeedback('error', err?.message || 'Failed to update dish availability')
      }
    },
    [showFeedback]
  )

  const persistPrepTime = useCallback(
    async (item: MenuItem, rawMinutes: string) => {
      const parsed = parseInt(rawMinutes, 10)
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 480) {
        showFeedback('error', 'Preparation time must be between 1 and 480 minutes.')
        return false
      }
      if (parsed === item.prepTime) return true

      const previousPrep = item.prepTime
      setItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, prepTime: parsed } : i))
      )

      try {
        const res = await fetch(`/api/menu/items/${item.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prepTime: parsed }),
        })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.success) {
          throw new Error(json?.message || 'Failed to update preparation time')
        }
        if (json.data) {
          setItems((prev) =>
            prev.map((i) => (i.id === item.id ? { ...i, ...json.data } : i))
          )
        }
        showFeedback('success', `Preparation time for "${item.name}" updated to ${parsed} min.`)
        return true
      } catch (err: any) {
        setItems((prev) =>
          prev.map((i) => (i.id === item.id ? { ...i, prepTime: previousPrep } : i))
        )
        showFeedback('error', err?.message || 'Failed to update preparation time')
        return false
      }
    },
    [showFeedback]
  )

  const handleStartPrepEdit = useCallback((item: MenuItem) => {
    setEditingPrepId(item.id)
    setEditingPrepValue(String(item.prepTime || 15))
  }, [])

  const handleCancelPrepEdit = useCallback(() => {
    setEditingPrepId(null)
    setEditingPrepValue('')
  }, [])

  const handleSavePrepEdit = useCallback(
    async (item: MenuItem) => {
      setSavingPrep(true)
      const ok = await persistPrepTime(item, editingPrepValue)
      setSavingPrep(false)
      if (ok) {
        setEditingPrepId(null)
      }
    },
    [editingPrepValue, persistPrepTime]
  )

  const handleSaveModalPrep = useCallback(
    async (nextMinutes?: number) => {
      if (!detailItem) return
      const targetVal = nextMinutes !== undefined ? String(nextMinutes) : modalPrepValue
      setModalPrepValue(targetVal)
      setSavingModalPrep(true)
      await persistPrepTime(detailItem, targetVal)
      setSavingModalPrep(false)
    },
    [detailItem, modalPrepValue, persistPrepTime]
  )

  return (
    <main className="flex flex-col gap-4 sm:gap-6 p-3 sm:p-6 min-w-0">
      {feedback && (
        <div
          role="alert"
          className={cn(
            'flex items-center gap-2 px-4 py-3 rounded-lg text-xs font-medium animate-in fade-in slide-in-from-top-1 border',
            feedback.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
              : 'bg-destructive/10 text-destructive border-destructive/20'
          )}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="size-4 shrink-0" />
          ) : (
            <AlertCircle className="size-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Summary Stats */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-4">
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total Dishes</p>
            <p className="text-2xl font-bold mt-0.5 text-foreground">{totalCount}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Available</p>
            <p className="text-2xl font-bold mt-0.5 text-emerald-600 dark:text-emerald-400">
              {availableCount}
            </p>
          </CardContent>
        </Card>
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Out of Stock</p>
            <p className="text-2xl font-bold mt-0.5 text-destructive">{outOfStockCount}</p>
          </CardContent>
        </Card>
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Categories</p>
            <p className="text-2xl font-bold mt-0.5 text-foreground">{categories.length}</p>
          </CardContent>
        </Card>
      </div>

      {/* Chef Toolbar: Search + Availability Filter + Restaurant Badge (no Add/QR/Admin controls) */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 flex-1 min-w-0 w-full sm:w-auto sm:max-w-md">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes or ingredients..."
              className="pl-9 h-9 bg-background/50 text-sm"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          {/* Availability Filter: All Dishes | Available | Out of Stock */}
          <div
            role="group"
            aria-label="Filter dishes by availability"
            className="inline-flex flex-wrap items-center rounded-lg border border-border/70 bg-muted/40 p-0.5 gap-0.5 max-w-full"
          >
            <button
              type="button"
              onClick={() => setAvailabilityFilter('all')}
              className={cn(
                'h-8 px-2.5 sm:px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                availabilityFilter === 'all'
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              All Dishes ({totalCount})
            </button>
            <button
              type="button"
              onClick={() => setAvailabilityFilter('available')}
              className={cn(
                'inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                availabilityFilter === 'available'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <PackageCheck className="size-3.5 shrink-0" />
              Available ({availableCount})
            </button>
            <button
              type="button"
              onClick={() => setAvailabilityFilter('out_of_stock')}
              className={cn(
                'inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                availabilityFilter === 'out_of_stock'
                  ? 'bg-destructive text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <PackageX className="size-3.5 shrink-0" />
              Out of Stock ({outOfStockCount})
            </button>
          </div>

          {restaurantName && (
            <Badge
              variant="secondary"
              className="h-9 px-3 text-xs font-semibold bg-primary/10 text-primary border border-primary/20 gap-1.5 max-w-full"
            >
              <Store className="size-3.5 shrink-0" />
              <span className="truncate">{restaurantName}</span>
            </Badge>
          )}
        </div>
      </div>

      {/* Category Tabs */}
      <Tabs value={selectedCategory} onValueChange={setSelectedCategory} className="w-full">
        <TabsList className="flex-wrap group-data-horizontal/tabs:h-auto h-auto! w-full justify-start gap-1.5 bg-transparent p-0">
          <TabsTrigger
            value="all"
            className="flex-none rounded-lg data-active:bg-primary data-active:text-primary-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground text-xs h-8 px-3 cursor-pointer border border-border/50"
          >
            All Categories
            <span className="ml-1.5 opacity-70">({items.length})</span>
          </TabsTrigger>
          {categories.map((cat) => (
            <TabsTrigger
              key={cat.id}
              value={cat.id}
              className="flex-none rounded-lg data-active:bg-primary data-active:text-primary-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground text-xs h-8 px-3 cursor-pointer border border-border/50"
            >
              {cat.name}
              <span className="ml-1.5 opacity-70">({categoryCounts.get(cat.id) || 0})</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {/* Dishes List */}
      <Card className="border-border/60 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex flex-col items-center justify-center p-12 text-muted-foreground gap-3">
            <Loader2 className="size-6 animate-spin text-primary" />
            <p className="text-xs">Loading restaurant dishes...</p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
            <div className="size-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-3">
              <UtensilsCrossed className="size-6" />
            </div>
            <h3 className="text-sm font-semibold text-foreground">
              {search.trim() || availabilityFilter !== 'all' || selectedCategory !== 'all'
                ? 'No Matching Dishes Found'
                : 'No Dishes Assigned Yet'}
            </h3>
            <p className="text-xs text-muted-foreground max-w-sm mt-1 mb-4">
              {search.trim() || availabilityFilter !== 'all' || selectedCategory !== 'all'
                ? 'Try clearing your search or switching the availability/category filter.'
                : 'Your Admin has not added any dishes to this restaurant yet.'}
            </p>
            {(search.trim() || availabilityFilter !== 'all' || selectedCategory !== 'all') && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch('')
                  setAvailabilityFilter('all')
                  setSelectedCategory('all')
                }}
              >
                Reset Filters
              </Button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-border/50">
            {filteredItems.map((item) => (
              <ChefDishRow
                key={item.id}
                item={item}
                isEditingPrep={editingPrepId === item.id}
                editingPrepValue={editingPrepValue}
                savingPrep={savingPrep}
                onEditingPrepValueChange={setEditingPrepValue}
                onStartPrepEdit={handleStartPrepEdit}
                onSavePrepEdit={handleSavePrepEdit}
                onCancelPrepEdit={handleCancelPrepEdit}
                onToggleAvailability={handleToggleAvailability}
                onOpenDetails={setDetailItemId}
              />
            ))}
          </div>
        )}
      </Card>

      {/* Dish Details & Ingredients Modal (Read-only details & ingredients + Availability & Prep Time controls) */}
      <Dialog
        open={Boolean(detailItem)}
        onOpenChange={(open) => {
          if (!open) setDetailItemId(null)
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[88vh] flex flex-col overflow-hidden">
          {detailItem && (
            <>
              <DialogHeader className="shrink-0">
                <div className="flex items-start gap-3 pr-6">
                  {detailItem.image && (
                    <div className="size-14 rounded-xl overflow-hidden shrink-0 border border-border bg-muted/40">
                      <img
                        src={detailItem.image}
                        alt={detailItem.name}
                        referrerPolicy="no-referrer"
                        className="size-full object-cover"
                      />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="flex items-center gap-2 flex-wrap text-base">
                      <span
                        className={cn(
                          'inline-flex size-4 shrink-0 items-center justify-center rounded-sm border-2',
                          detailItem.isVeg ? 'border-success' : 'border-destructive'
                        )}
                      >
                        <span
                          className={cn(
                            'size-2 rounded-full',
                            detailItem.isVeg ? 'bg-success' : 'bg-destructive'
                          )}
                        />
                      </span>
                      <span className="truncate">{detailItem.name}</span>
                    </DialogTitle>
                    <DialogDescription className="flex items-center gap-2 flex-wrap mt-1.5 text-xs">
                      <Badge variant="outline" className="text-[11px] capitalize">
                        {detailItem.category}
                      </Badge>
                      <span className="font-mono font-bold text-foreground">₹{detailItem.price}</span>
                      {detailItem.isVegan && (
                        <Badge variant="secondary" className="text-[10px] gap-1 text-emerald-600">
                          <Leaf className="size-2.5" /> Vegan
                        </Badge>
                      )}
                      {detailItem.isSpicy && (
                        <Badge
                          variant="outline"
                          className="text-[10px] text-destructive border-destructive/30 gap-0.5"
                        >
                          <Flame className="size-2.5" /> Spicy
                        </Badge>
                      )}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1">
                {/* Description */}
                {detailItem.description && (
                  <div className="rounded-xl border border-border/60 bg-muted/20 p-3 text-xs text-muted-foreground leading-relaxed">
                    {detailItem.description}
                  </div>
                )}

                {/* Allergens / Variants if configured */}
                {(detailItem.allergens || (detailItem.variants && detailItem.variants.length > 0)) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {detailItem.allergens && (
                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
                        <p className="font-semibold text-amber-600 dark:text-amber-400 mb-0.5">
                          Allergens
                        </p>
                        <p className="text-muted-foreground">{detailItem.allergens}</p>
                      </div>
                    )}
                    {detailItem.variants && detailItem.variants.length > 0 && (
                      <div className="rounded-xl border border-border/60 bg-muted/20 p-3 text-xs">
                        <p className="font-semibold text-foreground mb-1">Portion Variants</p>
                        <div className="flex flex-wrap gap-1.5">
                          {detailItem.variants.map((v) => (
                            <Badge key={v.id} variant="outline" className="text-[11px]">
                              {v.name} (+₹{v.price})
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Kitchen Controls: Availability & Preparation Time */}
                <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-foreground">Dish Availability</p>
                      <p className="text-[11px] text-muted-foreground">
                        Mark out of stock if ingredients are unavailable
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={detailItem.isAvailable}
                      onClick={() => handleToggleAvailability(detailItem)}
                      className={cn(
                        'inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer shrink-0',
                        detailItem.isAvailable
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : 'border-destructive/30 bg-destructive/10 text-destructive'
                      )}
                    >
                      {detailItem.isAvailable ? (
                        <>
                          <ToggleRight className="size-4" />
                          <span>Available</span>
                        </>
                      ) : (
                        <>
                          <ToggleLeft className="size-4" />
                          <span>Out of Stock</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="border-t border-border/60 pt-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="chef-modal-prep" className="text-xs font-semibold">
                        Preparation Time (minutes)
                      </Label>
                      <span className="text-[11px] text-muted-foreground">
                        Current: <strong className="text-foreground">{detailItem.prepTime} min</strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        id="chef-modal-prep"
                        type="number"
                        min={1}
                        max={480}
                        value={modalPrepValue}
                        onChange={(e) => setModalPrepValue(e.target.value)}
                        className="h-8 w-24 text-xs font-mono"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={savingModalPrep}
                        onClick={() => handleSaveModalPrep()}
                        className="h-8 text-xs cursor-pointer"
                      >
                        {savingModalPrep ? (
                          <Loader2 className="size-3.5 animate-spin mr-1" />
                        ) : null}
                        Update Prep Time
                      </Button>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {CHEF_PREP_PRESETS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          disabled={savingModalPrep}
                          onClick={() => handleSaveModalPrep(mins)}
                          className={cn(
                            'px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer',
                            detailItem.prepTime === mins
                              ? 'border-primary bg-primary/15 text-primary'
                              : 'border-border bg-background hover:border-primary/50 text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Ingredients / Recipe List (Read-Only) */}
                <div className="rounded-xl border border-border bg-muted/15 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold flex items-center gap-1.5 text-foreground">
                      <ChefHat className="size-3.5 text-amber-500" />
                      Ingredients (Per Serving)
                    </h4>
                    {detailItem.maxServings !== null && detailItem.maxServings !== undefined && (
                      <Badge variant="outline" className="text-[10px] font-mono">
                        Est. stock: {detailItem.maxServings} servings
                      </Badge>
                    )}
                  </div>

                  {detailItem.recipe && detailItem.recipe.length > 0 ? (
                    <div className="divide-y divide-border/50 rounded-lg border border-border/60 bg-background">
                      {detailItem.recipe.map((ing, idx) => {
                        const isMissing = detailItem.missingIngredients?.some(
                          (m) =>
                            m.toLowerCase() === ing.ingredientName.toLowerCase() ||
                            m.toLowerCase().includes(ing.ingredientName.toLowerCase()) ||
                            ing.ingredientName.toLowerCase().includes(m.toLowerCase())
                        )
                        return (
                          <div
                            key={`${ing.ingredientName}-${idx}`}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-medium text-foreground truncate">
                                {ing.ingredientName}
                              </span>
                              {isMissing && (
                                <Badge
                                  variant="secondary"
                                  className="text-[10px] h-4 px-1.5 text-destructive bg-destructive/10 border border-destructive/20"
                                >
                                  Out of Stock
                                </Badge>
                              )}
                            </div>
                            <span className="font-mono text-muted-foreground shrink-0">
                              {ing.quantity} {ing.unit}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground py-2">
                      No ingredients linked to this dish by Admin yet.
                    </p>
                  )}
                </div>
              </div>

              <DialogFooter className="shrink-0 pt-2 border-t">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDetailItemId(null)}
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  )
}

export function MenuManagement({ initialRole }: { initialRole?: string } = {}) {
  const { auth, loading: authLoading } = useAuthContext()
  const resolvedRole = String(
    (!authLoading ? auth?.role : undefined) || initialRole || auth?.role || ''
  )
    .toUpperCase()
    .trim()
  const isChef = resolvedRole === 'CHEF'
  const roleReady = Boolean(resolvedRole) || !authLoading

  if (!roleReady) {
    return (
      <main className="flex flex-col gap-6 p-6">
        <div className="flex flex-col items-center justify-center p-12 text-muted-foreground gap-3">
          <Loader2 className="size-6 animate-spin text-primary" />
          <p className="text-xs">Loading menu management...</p>
        </div>
      </main>
    )
  }

  if (isChef) {
    return <ChefMenuView defaultRestaurantName={auth?.restaurantName} />
  }

  return <AdminMenuManagement />
}

function AdminMenuManagement() {
  const { auth } = useAuthContext()
  const isSuperAdmin =
    String(auth?.role || '').toUpperCase() === 'SUPER_ADMIN' ||
    String(auth?.role || '').toUpperCase() === 'SUPERADMIN'
  const [scanMenuOpen, setScanMenuOpen] = useState(false)
  const [items, setItems] = useState<MenuItem[]>([])
  const [categories, setCategories] = useState<MenuCategory[]>([])
  const [restaurants, setRestaurants] = useState<Array<{ id: string; name: string; cuisineType?: string | null }>>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [selectedRestaurantFilter, setSelectedRestaurantFilter] = useState('all')
  const [editRestaurantId, setEditRestaurantId] = useState('')

  // Modals state
  const [addItemOpen, setAddItemOpen] = useState(false)
  const [addCatOpen, setAddCatOpen] = useState(false)
  const [editItemOpen, setEditItemOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Add Item form state
  const [name, setName] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [selectedRestaurantId, setSelectedRestaurantId] = useState('')
  const [newRestaurantName, setNewRestaurantName] = useState('')
  const [price, setPrice] = useState('')
  const [costPrice, setCostPrice] = useState('')
  const [description, setDescription] = useState('')
  const [isVeg, setIsVeg] = useState(true)
  const [isSpicy, setIsSpicy] = useState(false)
  const [prepTime, setPrepTime] = useState('15')
  const [isAvailable, setIsAvailable] = useState(true)
  const [image, setImage] = useState('')
  const [uploadingImage, setUploadingImage] = useState(false)
  const [imageLoadError, setImageLoadError] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [newItemRecipe, setNewItemRecipe] = useState<RecipeRow[]>([])
  const [editItemRecipe, setEditItemRecipe] = useState<RecipeRow[]>([])
  const [editRecipeLoading, setEditRecipeLoading] = useState(false)
  const [recipeError, setRecipeError] = useState<string | null>(null)
  const editFileInputRef = useRef<HTMLInputElement>(null)
  const lastInventoryFetchRef = useRef<number>(0)
  const [qrGeneratorOpen, setQrGeneratorOpen] = useState(false)

  const uploadImageWithPreview = async (
    file: File,
    onUrl: (url: string) => void,
    setBusy: (busy: boolean) => void
  ) => {
    try {
      setBusy(true)

      // 1. Instant client preview with FileReader
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          onUrl(reader.result)
        }
      }
      reader.readAsDataURL(file)

      // 2. Server upload via /api/upload
      const formData = new FormData()
      formData.append('file', file)

      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      })

      const json = await res.json()
      if (res.ok && json.success && json.url) {
        onUrl(json.url)
      }
    } catch (err) {
      console.warn('Upload error, kept data URL preview:', err)
    } finally {
      setBusy(false)
    }
  }

  // Handle direct file upload from device / camera
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setImageLoadError(false)
    await uploadImageWithPreview(file, setImage, setUploadingImage)
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (editFileInputRef.current) editFileInputRef.current.value = ''
  }

  // Recipe / Bill of Materials (BOM) state
  const [recipeOpen, setRecipeOpen] = useState(false)
  const [recipeItem, setRecipeItem] = useState<MenuItem | null>(null)
  const [recipeIngredients, setRecipeIngredients] = useState<RecipeRow[]>([])
  const [inventoryOptions, setInventoryOptions] = useState<
    Array<{
      key: string
      name: string
      sku: string
      quantity: number
      unit: string
      source: 'inventory' | 'raw_material' | 'both'
      inventoryItemId?: string
      rawMaterialId?: string
      status: 'in-stock' | 'low-stock' | 'out-of-stock'
    }>
  >([])
  const [recipeLoading, setRecipeLoading] = useState(false)
  const [recipeSaving, setRecipeSaving] = useState(false)

  // Add / Manage Category form state
  const [catName, setCatName] = useState('')
  const [catDescription, setCatDescription] = useState('')
  const [editingCatId, setEditingCatId] = useState<string | null>(null)
  const [editCatName, setEditCatName] = useState('')
  const [editCatDescription, setEditCatDescription] = useState('')
  const [savingCatId, setSavingCatId] = useState<string | null>(null)
  const [deletingCatId, setDeletingCatId] = useState<string | null>(null)
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null)
  const [reassignTargetCatId, setReassignTargetCatId] = useState<string>('')
  const [catError, setCatError] = useState<string | null>(null)

  const fetchRestaurants = useCallback(async () => {
    try {
      const res = await fetch('/api/restaurants?scoped=true', { cache: 'no-store' })
      const json = await res.json()
      if (json.success && Array.isArray(json.data)) {
        setRestaurants(json.data)
        setSelectedRestaurantId((prev) => {
          if (prev && (prev === '__new__' || json.data.some((r: any) => r.id === prev))) {
            return prev
          }
          return json.data[0]?.id || '__new__'
        })
      }
    } catch (err) {
      console.error('Failed to fetch restaurants:', err)
    }
  }, [])

  useEffect(() => {
    const onRestaurantCreated = (event: Event) => {
      const created = (event as CustomEvent<{ id?: string }>).detail
      fetchRestaurants()
      if (created?.id) {
        setSelectedRestaurantId(created.id)
      }
    }
    window.addEventListener('rms:restaurant-created', onRestaurantCreated)
    return () => window.removeEventListener('rms:restaurant-created', onRestaurantCreated)
  }, [fetchRestaurants])

  // Fetch live categories, restaurants and items (including recipes for instant 0ms Edit modal opening)
  const loadMenuData = useCallback(async (showLoading = true) => {
    try {
      if (showLoading) setLoading(true)
      const [catRes, itemsRes, restRes] = await Promise.all([
        fetch('/api/menu/categories', { cache: 'no-store' }),
        fetch('/api/menu/items?includeRecipe=true', { cache: 'no-store' }),
        fetch('/api/restaurants?scoped=true', { cache: 'no-store' }),
      ])
      const [catJson, itemsJson, restJson] = await Promise.all([
        catRes.json(),
        itemsRes.json(),
        restRes.json(),
      ])

      if (restJson.success && Array.isArray(restJson.data)) {
        setRestaurants(restJson.data)
        setSelectedRestaurantId((prev) => prev || restJson.data[0]?.id || '__new__')
      }

      if (catJson.success && Array.isArray(catJson.data)) {
        const cleanCats = catJson.data.filter((c: any) => (c.name || '').toLowerCase().trim() !== 'inventory')
        setCategories(cleanCats)
        setCategoryId((prev) => prev || (cleanCats[0]?.id || ''))
      }
      if (itemsJson.success && Array.isArray(itemsJson.data)) {
        const cleanItems = itemsJson.data.filter(
          (item: any) =>
            (item.category || '').toLowerCase().trim() !== 'inventory' &&
            !/^sku:\s*[^\s|]+\s*\|/i.test(item.description || '')
        )
        setItems(cleanItems)
      } else {
        setItems([])
      }
    } catch (err) {
      console.error('Failed to load menu data:', err)
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [])

  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch('/api/menu/categories', { cache: 'no-store' })
      const json = await res.json()
      if (json.success && Array.isArray(json.data)) {
        const cleanCats = json.data.filter((c: any) => (c.name || '').toLowerCase().trim() !== 'inventory')
        setCategories(cleanCats)
      }
    } catch (err) {
      console.error('Failed to load menu categories:', err)
    }
  }, [])

  const fetchItems = useCallback(async () => {
    await loadMenuData(false)
  }, [loadMenuData])

  const fetchInventoryOptions = useCallback(async (force = false) => {
    const now = Date.now()
    if (!force && lastInventoryFetchRef.current > 0 && now - lastInventoryFetchRef.current < 5000) {
      return
    }
    try {
      const res = await fetch('/api/inventory/recipes?optionsOnly=true', { cache: 'no-store' })
      const json = await res.json()
      if (json.success && Array.isArray(json.data?.inventoryOptions)) {
        lastInventoryFetchRef.current = Date.now()
        setInventoryOptions(json.data.inventoryOptions)
      }
    } catch (err) {
      console.error('Failed to load inventory options:', err)
    }
  }, [])

  useEffect(() => {
    loadMenuData(true)
    fetchInventoryOptions(true)
  }, [loadMenuData, fetchInventoryOptions])

  useEffect(() => {
    const onMenuImported = () => {
      loadMenuData(false)
    }
    window.addEventListener('rms:menu-imported', onMenuImported)
    return () => window.removeEventListener('rms:menu-imported', onMenuImported)
  }, [loadMenuData])

  // Refresh inventory stock options in background whenever Add or Edit Item modal opens
  useEffect(() => {
    if (addItemOpen || editItemOpen) {
      fetchInventoryOptions(false)
    }
  }, [addItemOpen, editItemOpen, fetchInventoryOptions])

  // Toggle item availability
  const handleToggleAvailability = async (item: MenuItem) => {
    const newStatus = !item.isAvailable
    // Optimistic UI update
    setItems((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, isAvailable: newStatus } : i))
    )

    try {
      const res = await fetch(`/api/menu/items/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isAvailable: newStatus }),
      })
      if (!res.ok) throw new Error('Failed to update')
    } catch (err) {
      // Revert on error
      setItems((prev) =>
        prev.map((i) => (i.id === item.id ? { ...i, isAvailable: item.isAvailable } : i))
      )
    }
  }

  // Delete item
  const handleDeleteItem = async (itemId: string, itemName: string) => {
    if (!window.confirm(`Are you sure you want to remove "${itemName}" from the menu?`)) {
      return
    }

    try {
      const res = await fetch(`/api/menu/items/${itemId}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (json.success) {
        setItems((prev) => prev.filter((i) => i.id !== itemId))
        fetchCategories()
        setFeedback({ type: 'success', message: `"${itemName}" removed successfully.` })
        setTimeout(() => setFeedback(null), 3000)
      } else {
        alert(json.message || 'Failed to delete item')
      }
    } catch (err) {
      console.error('Delete item error:', err)
      alert('Network error while deleting item')
    }
  }

  // Open Recipe / BOM configuration modal
  const openRecipeModal = async (item: MenuItem) => {
    setRecipeItem(item)
    setRecipeOpen(true)
    setRecipeLoading(true)
    try {
      const res = await fetch(`/api/inventory/recipes?menuItemId=${item.id}`, { cache: 'no-store' })
      const json = await res.json()
      if (json.success && Array.isArray(json.data?.inventoryOptions)) {
        setInventoryOptions(json.data.inventoryOptions)
      }
      if (json.success && json.data?.recipe) {
        setRecipeIngredients(
          json.data.recipe.map((r: any) => ({
            inventoryItemId: r.inventoryItemId,
            rawMaterialId: r.rawMaterialId,
            sku: r.sku,
            ingredientName: r.ingredientName,
            quantity: String(r.quantity),
            unit: r.unit || 'kg',
          }))
        )
      } else {
        setRecipeIngredients([])
      }
    } catch (err) {
      console.error('Failed to load recipe:', err)
    } finally {
      setRecipeLoading(false)
    }
  }

  const mapRecipeToRows = useCallback(
    (recipe: any[]): RecipeRow[] =>
      recipe.map((r: any) => ({
        inventoryItemId: r.inventoryItemId,
        rawMaterialId: r.rawMaterialId,
        sku: r.sku,
        ingredientName: r.ingredientName || '',
        quantity: String(r.quantity ?? '0.1'),
        unit: r.unit || 'kg',
      })),
    []
  )

  const createDefaultRecipeRow = useCallback(
    (): RecipeRow => ({
      ingredientName: inventoryOptions[0]?.name || '',
      quantity: '0.1',
      unit: inventoryOptions[0]?.unit || 'kg',
      inventoryItemId: inventoryOptions[0]?.inventoryItemId,
      rawMaterialId: inventoryOptions[0]?.rawMaterialId,
      sku: inventoryOptions[0]?.sku,
    }),
    [inventoryOptions]
  )

  const validateAndNormalizeRecipe = useCallback((rows: RecipeRow[]) => {
    if (!rows || rows.length === 0) {
      return {
        valid: false as const,
        error: 'Please link at least one raw material / ingredient (required).',
      }
    }

    const normalized: RecipeIngredientPayload[] = []
    for (const r of rows) {
      const ingredientName = r.ingredientName.trim()
      if (!ingredientName) {
        return {
          valid: false as const,
          error: 'Please select an inventory item or enter an ingredient name for every row.',
        }
      }
      const parsedQty = parseFloat(r.quantity)
      if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
        return {
          valid: false as const,
          error: `Please enter a valid quantity (> 0) for "${ingredientName}".`,
        }
      }
      normalized.push({
        inventoryItemId: r.inventoryItemId,
        rawMaterialId: r.rawMaterialId,
        sku: r.sku,
        ingredientName,
        quantity: parsedQty,
        unit: r.unit.trim() || 'kg',
      })
    }

    return { valid: true as const, recipe: normalized }
  }, [])

  // Save Recipe / BOM configuration
  const handleSaveRecipe = async () => {
    if (!recipeItem) return
    const validation = validateAndNormalizeRecipe(recipeIngredients)
    if (!validation.valid) {
      alert(validation.error)
      return
    }

    try {
      setRecipeSaving(true)
      const res = await fetch('/api/inventory/recipes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          menuItemId: recipeItem.id,
          recipe: validation.recipe,
        }),
      })

      const json = await res.json()
      if (json.success) {
        setRecipeOpen(false)
        await fetchItems()
        setFeedback({
          type: 'success',
          message: `Recipe saved! Raw materials will auto-deduct when "${recipeItem.name}" is prepared.`,
        })
      } else {
        alert(json.error || 'Failed to save recipe')
      }
    } catch (err) {
      console.error('Failed to save recipe:', err)
      alert('Network error saving recipe')
    } finally {
      setRecipeSaving(false)
    }
  }

  // Pre-indexed O(1) lookup maps for inventory options
  const inventoryLookup = useMemo(() => {
    const byInvId = new Map<string, (typeof inventoryOptions)[number]>()
    const byRawId = new Map<string, (typeof inventoryOptions)[number]>()
    const bySku = new Map<string, (typeof inventoryOptions)[number]>()
    const byName = new Map<string, (typeof inventoryOptions)[number]>()
    const byKey = new Map<string, (typeof inventoryOptions)[number]>()

    for (const opt of inventoryOptions) {
      byKey.set(opt.key, opt)
      if (opt.inventoryItemId) byInvId.set(opt.inventoryItemId, opt)
      if (opt.rawMaterialId) byRawId.set(opt.rawMaterialId, opt)
      if (opt.sku) bySku.set(opt.sku.toLowerCase(), opt)
      if (opt.name) byName.set(opt.name.toLowerCase().trim(), opt)
    }

    return { byInvId, byRawId, bySku, byName, byKey }
  }, [inventoryOptions])

  const inventorySelectOptions = useMemo(
    () =>
      inventoryOptions.map((opt) => (
        <option key={opt.key} value={opt.key}>
          {opt.name} ({opt.quantity} {opt.unit}{' '}
          {opt.status === 'out-of-stock'
            ? '• OUT OF STOCK'
            : opt.status === 'low-stock'
            ? '• Low'
            : '• In Stock'}
          )
        </option>
      )),
    [inventoryOptions]
  )

  // Resolve matching inventory option for a recipe ingredient row in O(1) for exact matches
  const findMatchedInventory = useCallback(
    (ing: {
      inventoryItemId?: string
      rawMaterialId?: string
      sku?: string
      ingredientName: string
    }) => {
      if (ing.inventoryItemId) {
        const hit = inventoryLookup.byInvId.get(ing.inventoryItemId)
        if (hit) return hit
      }
      if (ing.rawMaterialId) {
        const hit = inventoryLookup.byRawId.get(ing.rawMaterialId)
        if (hit) return hit
      }
      if (ing.sku) {
        const hit = inventoryLookup.bySku.get(ing.sku.toLowerCase())
        if (hit) return hit
      }
      const norm = ing.ingredientName.toLowerCase().trim()
      if (!norm) return undefined
      const exactHit = inventoryLookup.byName.get(norm)
      if (exactHit) return exactHit
      return inventoryOptions.find((opt) => opt.name.toLowerCase().includes(norm))
    },
    [inventoryLookup, inventoryOptions]
  )

  // Shared helper to render inventory-linked recipe rows in Add Item, Edit Item, and Recipe dialogs
  const renderRecipeRows = (
    rows: RecipeRow[],
    setRows: React.Dispatch<React.SetStateAction<RecipeRow[]>>,
    onClearError?: () => void
  ) => (
    <div className="space-y-2">
      {rows.map((ing, idx) => {
        const matched = findMatchedInventory(ing)
        return (
          <div key={idx} className="space-y-1.5 bg-background border rounded-lg p-2.5 shadow-xs">
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <select
                  value={matched?.key || '__custom__'}
                  onChange={(e) => {
                    onClearError?.()
                    const val = e.target.value
                    if (val === '__custom__') {
                      setRows((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                inventoryItemId: undefined,
                                rawMaterialId: undefined,
                                sku: undefined,
                              }
                            : item
                        )
                      )
                      return
                    }
                    const picked = inventoryLookup.byKey.get(val)
                    if (picked) {
                      setRows((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                ingredientName: picked.name,
                                unit: picked.unit || item.unit,
                                inventoryItemId: picked.inventoryItemId,
                                rawMaterialId: picked.rawMaterialId,
                                sku: picked.sku,
                              }
                            : item
                        )
                      )
                    }
                  }}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs font-medium"
                >
                  <option value="__custom__">-- Custom / Type Name --</option>
                  {inventorySelectOptions}
                </select>
              </div>
              <div className="w-20">
                <Input
                  type="number"
                  step="0.001"
                  min="0.001"
                  required
                  placeholder="Qty"
                  value={ing.quantity}
                  onChange={(e) => {
                    onClearError?.()
                    const val = e.target.value
                    setRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, quantity: val } : item))
                    )
                  }}
                  className="h-8 text-xs text-right font-mono"
                />
              </div>
              <div className="w-16">
                <select
                  value={ing.unit}
                  onChange={(e) => {
                    onClearError?.()
                    const val = e.target.value
                    setRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, unit: val } : item))
                    )
                  }}
                  className="h-8 w-full rounded-md border border-input bg-background px-1.5 text-xs"
                >
                  <option value="kg">kg</option>
                  <option value="g">g</option>
                  <option value="L">L</option>
                  <option value="ml">ml</option>
                  <option value="pcs">pcs</option>
                </select>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 text-muted-foreground hover:text-destructive shrink-0"
                onClick={() => {
                  onClearError?.()
                  setRows((prev) => prev.filter((_, i) => i !== idx))
                }}
                title="Remove Ingredient"
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>

            {!matched && (
              <Input
                required
                placeholder="Ingredient Name (e.g. Paneer, Onion, Oil)"
                value={ing.ingredientName}
                onChange={(e) => {
                  onClearError?.()
                  const val = e.target.value
                  setRows((prev) =>
                    prev.map((item, i) =>
                      i === idx
                        ? {
                            ...item,
                            ingredientName: val,
                            inventoryItemId: undefined,
                            rawMaterialId: undefined,
                            sku: undefined,
                          }
                        : item
                    )
                  )
                }}
                className="h-7 text-xs"
              />
            )}

            <div className="flex items-center justify-between text-[11px] px-0.5">
              {matched ? (
                <span
                  className={cn(
                    'font-medium',
                    matched.status === 'out-of-stock'
                      ? 'text-destructive'
                      : matched.status === 'low-stock'
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                  )}
                >
                  {matched.status === 'out-of-stock'
                    ? `⚠️ Out of Stock in Inventory (0 ${matched.unit})`
                    : `✓ Linked to Inventory: ${matched.quantity} ${matched.unit} available`}
                </span>
              ) : (
                <span className="text-amber-600">
                  ⚠️ Not found in Inventory — add &quot;{ing.ingredientName || 'item'}&quot; in Inventory for auto-deduction
                </span>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )

  // Shared required Raw Materials / Inventory Link card for Add & Edit Item dialogs
  const renderInventoryLinkSection = (params: {
    rows: RecipeRow[]
    setRows: React.Dispatch<React.SetStateAction<RecipeRow[]>>
    loading?: boolean
    error?: string | null
    onClearError?: () => void
  }) => {
    const { rows, setRows, loading: isLoadingRows, error, onClearError } = params
    return (
      <div
        className={cn(
          'p-3 rounded-xl border space-y-2.5 transition-colors',
          error ? 'border-destructive/60 bg-destructive/5' : 'border-border bg-muted/20'
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <Label className="text-xs font-bold flex items-center gap-1.5">
              <ChefHat className="size-3.5 text-amber-500" />
              Raw Materials / Inventory Link *
            </Label>
            <p className="text-[10px] text-muted-foreground">
              Required: Link ingredients to Inventory; stock auto-deducts when Chef marks Ready.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-[11px] px-2 gap-1 shrink-0 cursor-pointer"
            onClick={() => {
              onClearError?.()
              setRows((prev) => [...prev, createDefaultRecipeRow()])
            }}
          >
            <Plus className="size-3" /> Add Ingredient
          </Button>
        </div>

        {error && (
          <div className="flex items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] font-medium text-destructive">
            <AlertCircle className="size-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {isLoadingRows ? (
          <div className="py-3 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin text-primary" />
            <span>Loading linked raw materials...</span>
          </div>
        ) : rows.length > 0 ? (
          renderRecipeRows(rows, setRows, onClearError)
        ) : (
          <div className="rounded-lg border border-dashed border-amber-500/40 bg-amber-500/5 px-3 py-2.5 text-[11px] text-amber-700 dark:text-amber-400">
            No raw materials linked yet. Click <strong>+ Add Ingredient</strong> to link at least one ingredient.
          </div>
        )}
      </div>
    )
  }

  // Open Add Item Modal with clean reset state
  const openAddModal = () => {
    if (categories.length === 0) {
      alert('Please create at least one category before adding menu items.')
      setAddCatOpen(true)
      return
    }
    setEditingItem(null)
    setName('')
    setCategoryId((prev) =>
      categories.some((c) => c.id === prev) ? prev : categories[0]?.id || ''
    )
    setSelectedRestaurantId((prev) =>
      prev && restaurants.some((r) => r.id === prev)
        ? prev
        : restaurants[0]?.id || '__new__'
    )
    setNewRestaurantName('')
    setPrice('')
    setCostPrice('')
    setDescription('')
    setIsVeg(true)
    setIsSpicy(false)
    setPrepTime('15')
    setIsAvailable(true)
    setImage('')
    setImageLoadError(false)
    setNewItemRecipe([])
    setRecipeError(null)
    setAddItemOpen(true)
  }

  // Handle Add Item Submit
  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault()
    const isCreatingNewRestaurant = selectedRestaurantId === '__new__' || restaurants.length === 0
    if (isCreatingNewRestaurant && !newRestaurantName.trim()) {
      alert('Please enter a restaurant name or select an existing restaurant.')
      return
    }
    if (!name.trim() || !categoryId || !price) {
      alert('Item name, category, and price are required.')
      return
    }

    const recipeCheck = validateAndNormalizeRecipe(newItemRecipe)
    if (!recipeCheck.valid) {
      setRecipeError(recipeCheck.error)
      return
    }

    setSaving(true)
    setRecipeError(null)
    try {
      const res = await fetch('/api/menu/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          categoryId,
          ...(isCreatingNewRestaurant
            ? { restaurantName: newRestaurantName.trim() }
            : selectedRestaurantId
            ? { restaurantId: selectedRestaurantId }
            : {}),
          price: parseFloat(price),
          costPrice: costPrice ? parseFloat(costPrice) : undefined,
          description: description.trim(),
          isVeg,
          isSpicy,
          prepTime: parseInt(prepTime) || 15,
          isAvailable,
          imageUrl: image.trim(),
          image: image.trim(),
          recipe: recipeCheck.recipe,
        }),
      })

      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to add item')
      }

      // Prepend newly created item
      setItems((prev) => [json.data, ...prev])
      fetchCategories()
      if (isCreatingNewRestaurant) {
        await fetchRestaurants()
        if (json.data?.restaurantId) {
          setSelectedRestaurantId(json.data.restaurantId)
        }
        setNewRestaurantName('')
      }
      setAddItemOpen(false)

      // Reset form
      setName('')
      setPrice('')
      setCostPrice('')
      setDescription('')
      setIsVeg(true)
      setIsSpicy(false)
      setPrepTime('15')
      setIsAvailable(true)
      setImage('')
      setImageLoadError(false)
      setNewItemRecipe([])
      setRecipeError(null)

      setFeedback({ type: 'success', message: `Item "${json.data.name}" added to menu!` })
      setTimeout(() => setFeedback(null), 3500)
    } catch (err: any) {
      alert(err.message || 'Error creating menu item')
    } finally {
      setSaving(false)
    }
  }

  const loadEditItemRecipe = useCallback(
    async (itemId: string) => {
      setEditRecipeLoading(true)
      try {
        const res = await fetch(`/api/inventory/recipes?menuItemId=${itemId}`, { cache: 'no-store' })
        const json = await res.json()
        if (json.success && Array.isArray(json.data?.inventoryOptions)) {
          lastInventoryFetchRef.current = Date.now()
          setInventoryOptions(json.data.inventoryOptions)
        }
        if (json.success && Array.isArray(json.data?.recipe)) {
          setEditItemRecipe(mapRecipeToRows(json.data.recipe))
        }
      } catch (err) {
        console.error('Failed to load edit item recipe:', err)
      } finally {
        setEditRecipeLoading(false)
      }
    },
    [mapRecipeToRows]
  )

  // Open Edit Item Modal (0ms instant when recipe is already hydrated)
  const openEditModal = (item: MenuItem) => {
    setEditingItem(item)
    setName(item.name)
    setCategoryId(item.categoryId)
    setEditRestaurantId(item.restaurantId || restaurants[0]?.id || '')
    setPrice(String(item.price))
    setCostPrice(item.costPrice ? String(item.costPrice) : '')
    setDescription(item.description || '')
    setIsVeg(item.isVeg)
    setIsSpicy(Boolean(item.isSpicy))
    setPrepTime(String(item.prepTime || 15))
    setIsAvailable(item.isAvailable)
    setImage(item.image || (item as any).imageUrl || '')
    setImageLoadError(false)
    setRecipeError(null)

    if (Array.isArray(item.recipe) && item.recipe.length > 0) {
      setEditItemRecipe(mapRecipeToRows(item.recipe))
      setEditRecipeLoading(false)
    } else if (Array.isArray(item.recipe)) {
      setEditItemRecipe([])
      setEditRecipeLoading(false)
    } else {
      setEditItemRecipe([])
      loadEditItemRecipe(item.id)
    }

    setEditItemOpen(true)
  }

  const handleUpdateItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingItem) return

    if (!name.trim() || !categoryId || !price) {
      alert('Item name, category, and price are required.')
      return
    }

    const recipeCheck = validateAndNormalizeRecipe(editItemRecipe)
    if (!recipeCheck.valid) {
      setRecipeError(recipeCheck.error)
      return
    }

    const targetItem = editingItem
    const nextName = name.trim()
    const nextPrice = parseFloat(price)
    const nextCostPrice = costPrice ? parseFloat(costPrice) : undefined
    const nextDescription = description.trim()
    const nextPrepTime = parseInt(prepTime) || 15
    const nextImage = image.trim()
    const matchedCat = categories.find((c) => c.id === categoryId)

    const optimisticItem: MenuItem = {
      ...targetItem,
      name: nextName,
      categoryId,
      restaurantId: editRestaurantId || targetItem.restaurantId,
      category: matchedCat?.name || targetItem.category,
      price: !isNaN(nextPrice) ? nextPrice : targetItem.price,
      costPrice: nextCostPrice,
      description: nextDescription,
      isVeg,
      isSpicy,
      prepTime: nextPrepTime,
      isAvailable,
      image: nextImage,
      recipe: recipeCheck.recipe,
    }

    const previousItems = items
    setItems((prev) => prev.map((i) => (i.id === targetItem.id ? optimisticItem : i)))
    setEditItemOpen(false)
    setEditingItem(null)
    setImage('')
    setImageLoadError(false)
    setEditItemRecipe([])
    setRecipeError(null)
    setFeedback({ type: 'success', message: `Item "${nextName}" updated!` })
    setTimeout(() => setFeedback(null), 3000)

    try {
      const res = await fetch(`/api/menu/items/${targetItem.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: nextName,
          categoryId,
          ...(editRestaurantId ? { restaurantId: editRestaurantId } : {}),
          price: nextPrice,
          costPrice: nextCostPrice,
          description: nextDescription,
          isVeg,
          isSpicy,
          prepTime: nextPrepTime,
          isAvailable,
          imageUrl: nextImage,
          image: nextImage,
          recipe: recipeCheck.recipe,
        }),
      })

      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to update item')
      }

      if (json.data) {
        setItems((prev) => prev.map((i) => (i.id === targetItem.id ? json.data : i)))
      }
      if (editRestaurantId && editRestaurantId !== targetItem.restaurantId) {
        fetchCategories()
      }
    } catch (err: any) {
      setItems(previousItems)
      setFeedback({ type: 'error', message: err.message || 'Error updating item' })
      setTimeout(() => setFeedback(null), 4000)
    }
  }

  // Handle Create Category Submit
  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!catName.trim()) {
      setCatError('Category name is required')
      return
    }

    setSaving(true)
    setCatError(null)
    try {
      const res = await fetch('/api/menu/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: catName.trim(),
          description: catDescription.trim(),
        }),
      })

      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to create category')
      }

      if (json.data) {
        setCategories((prev) => [...prev.filter((c) => c.id !== json.data.id), json.data])
      }
      setAddCatOpen(false)
      setCatName('')
      setCatDescription('')
      setCatError(null)

      setFeedback({ type: 'success', message: `Category "${json.data.name}" created!` })
      setTimeout(() => setFeedback(null), 3000)
    } catch (err: any) {
      setCatError(err.message || 'Error creating category')
    } finally {
      setSaving(false)
    }
  }

  // Handle Inline Category Edit Save (0ms optimistic update + fast PATCH sync)
  const handleUpdateCategory = async (cat: MenuCategory) => {
    const trimmedName = editCatName.trim()
    const trimmedDesc = editCatDescription.trim()

    if (!trimmedName) {
      setCatError('Category name is required')
      return
    }
    if (trimmedName.toLowerCase() === 'inventory') {
      setCatError('"Inventory" is a reserved category name')
      return
    }
    const duplicate = categories.find(
      (c) => c.id !== cat.id && c.name.trim().toLowerCase() === trimmedName.toLowerCase()
    )
    if (duplicate) {
      setCatError(`Category "${trimmedName}" already exists`)
      return
    }

    // No-op fast exit if unchanged
    if (trimmedName === cat.name && trimmedDesc === (cat.description || '')) {
      setEditingCatId(null)
      setCatError(null)
      return
    }

    const previousCategories = categories
    const previousItems = items

    // 1. Instant 0ms optimistic UI update
    setCatError(null)
    setEditingCatId(null)
    setSavingCatId(cat.id)
    setCategories((prev) =>
      prev.map((c) =>
        c.id === cat.id ? { ...c, name: trimmedName, description: trimmedDesc } : c
      )
    )
    if (trimmedName !== cat.name) {
      setItems((prev) =>
        prev.map((i) =>
          i.categoryId === cat.id || i.category.toLowerCase() === cat.name.toLowerCase()
            ? { ...i, category: trimmedName }
            : i
        )
      )
    }
    setFeedback({ type: 'success', message: `Category "${trimmedName}" updated!` })
    setTimeout(() => setFeedback(null), 3000)

    // 2. Persist in DB without blocking UI close/interaction
    try {
      const res = await fetch(`/api/menu/categories/${encodeURIComponent(cat.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          description: trimmedDesc,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to update category')
      }
      if (json.data) {
        setCategories((prev) =>
          prev.map((c) => (c.id === cat.id ? { ...c, ...json.data } : c))
        )
      }
    } catch (err: any) {
      // Revert optimistic changes if server validation fails
      setCategories(previousCategories)
      setItems(previousItems)
      setEditingCatId(cat.id)
      setEditCatName(trimmedName)
      setEditCatDescription(trimmedDesc)
      setCatError(err.message || 'Failed to save category changes')
    } finally {
      setSavingCatId(null)
    }
  }

  // Handle Delete Category (supports empty delete, reassigning items, or force deleting with items)
  const handleDeleteCategory = async (
    cat: MenuCategory,
    options?: { force?: boolean; reassignTo?: string }
  ) => {
    setDeletingCatId(cat.id)
    setCatError(null)
    try {
      const params = new URLSearchParams()
      if (options?.force) params.set('force', 'true')
      if (options?.reassignTo) params.set('reassignTo', options.reassignTo)
      const qs = params.toString()

      const res = await fetch(
        `/api/menu/categories/${encodeURIComponent(cat.id)}${qs ? `?${qs}` : ''}`,
        { method: 'DELETE' }
      )
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Failed to delete category')
      }

      const remaining = categories.filter((c) => c.id !== cat.id)
      setCategories(remaining)
      setConfirmDeleteCatId(null)
      setReassignTargetCatId('')

      if (options?.force) {
        setItems((prev) =>
          prev.filter(
            (i) => i.categoryId !== cat.id && i.category.toLowerCase() !== cat.name.toLowerCase()
          )
        )
      } else if (options?.reassignTo) {
        const targetCat = remaining.find((c) => c.id === options.reassignTo)
        setItems((prev) =>
          prev.map((i) =>
            i.categoryId === cat.id || i.category.toLowerCase() === cat.name.toLowerCase()
              ? {
                  ...i,
                  categoryId: options.reassignTo!,
                  category: targetCat?.name || i.category,
                }
              : i
          )
        )
      }

      if (
        selectedCategory === cat.id ||
        selectedCategory.toLowerCase() === cat.name.toLowerCase()
      ) {
        setSelectedCategory('all')
      }
      if (categoryId === cat.id) {
        setCategoryId(remaining[0]?.id || '')
      }

      setFeedback({ type: 'success', message: json.message || `Category "${cat.name}" deleted!` })
      setTimeout(() => setFeedback(null), 3500)
      loadMenuData(false)
    } catch (err: any) {
      setCatError(err.message || 'Error deleting category')
    } finally {
      setDeletingCatId(null)
    }
  }

  // Memoized summary stats & category counts (single-pass O(N) only when items/categories change)
  const { summaryStats, categoryCounts } = useMemo(() => {
    let availableCount = 0
    let vegCount = 0
    const countsByCatId = new Map<string, number>()
    const countsByCatName = new Map<string, number>()

    for (const item of items) {
      if (item.isAvailable) availableCount++
      if (item.isVeg) vegCount++
      if (item.categoryId) {
        countsByCatId.set(item.categoryId, (countsByCatId.get(item.categoryId) || 0) + 1)
      }
      const catNameKey = (item.category || '').toLowerCase()
      if (catNameKey) {
        countsByCatName.set(catNameKey, (countsByCatName.get(catNameKey) || 0) + 1)
      }
    }

    const counts = new Map<string, number>()
    for (const cat of categories) {
      const byId = countsByCatId.get(cat.id) || 0
      const byName = countsByCatName.get(cat.name.toLowerCase()) || 0
      counts.set(cat.id, Math.max(byId, byName))
    }

    return {
      summaryStats: [
        { label: 'Total Items', value: items.length },
        { label: 'Available', value: availableCount },
        { label: 'Veg Items', value: vegCount },
        { label: 'Categories', value: categories.length },
      ],
      categoryCounts: counts,
    }
  }, [items, categories])

  // O(1) lookup map for restaurant names
  const restaurantNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const r of restaurants) {
      map.set(r.id, r.name)
    }
    return map
  }, [restaurants])

  // Filtered items based on search, restaurant filter, and selected category tab
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    const selectedLower = selectedCategory.toLowerCase()

    return items.filter((item) => {
      if (
        selectedRestaurantFilter !== 'all' &&
        item.restaurantId !== selectedRestaurantFilter
      ) {
        return false
      }

      const matchCat =
        selectedCategory === 'all' ||
        item.categoryId === selectedCategory ||
        item.category.toLowerCase() === selectedLower

      if (!matchCat) return false
      if (!q) return true

      const restName = item.restaurantId
        ? (restaurantNameById.get(item.restaurantId) || '').toLowerCase()
        : ''

      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        restName.includes(q)
      )
    })
  }, [items, selectedCategory, selectedRestaurantFilter, search, restaurantNameById])

  return (
    <main className="flex flex-col gap-4 sm:gap-6 p-3 sm:p-6 min-w-0">
      {/* Table QR Generator Modal */}
      <TableQRGenerator
        isOpen={qrGeneratorOpen}
        onClose={() => setQrGeneratorOpen(false)}
        restaurantName="RestoSphere"
      />
      {/* Menu Scan & Bulk Import Modal (Photo / PDF / Word Doc) */}
      <MenuScanImportDialog
        open={scanMenuOpen}
        onOpenChange={setScanMenuOpen}
        restaurants={restaurants}
        defaultRestaurantId={
          selectedRestaurantFilter !== 'all' ? selectedRestaurantFilter : restaurants[0]?.id
        }
        isSuperAdmin={isSuperAdmin}
        onImported={(res) => {
          setFeedback({ type: 'success', message: res.message })
          loadMenuData(false)
        }}
      />
      {/* Toast Feedback Alert */}
      {feedback && (
        <div
          role="alert"
          className={cn(
            'flex items-center gap-2 px-4 py-3 rounded-lg text-xs font-medium animate-in fade-in slide-in-from-top-1 border',
            feedback.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
              : 'bg-destructive/10 text-destructive border-destructive/20'
          )}
        >
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Summary stats from live PostgreSQL data */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-4">
        {summaryStats.map((s) => (
          <Card key={s.label} className="border-border/60 shadow-sm">
            <CardContent className="p-3.5 sm:p-4">
              <p className="text-xs text-muted-foreground">{s.label}</p>
              <p className="text-2xl font-bold mt-0.5 text-foreground">{s.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-center gap-2 w-full lg:flex-1 lg:max-w-xl min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search menu items..."
              className="pl-9 h-9 bg-background/50 text-sm w-full"
            />
          </div>
          {restaurants.length > 0 && (
            <select
              value={selectedRestaurantFilter}
              onChange={(e) => setSelectedRestaurantFilter(e.target.value)}
              aria-label="Filter by restaurant"
              className="h-9 rounded-md border border-input bg-background px-2 sm:px-2.5 py-1 text-xs font-medium shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring max-w-[140px] sm:max-w-[180px] shrink-0 truncate"
            >
              <option value="all">All Restaurants</option>
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          {/* Table QR Generator Button */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setQrGeneratorOpen(true)}
            className="gap-1.5 h-8 sm:h-9 text-xs font-semibold border-primary/40 text-primary hover:bg-primary/10 shadow-sm cursor-pointer shrink-0"
          >
            <QrCode className="size-3.5 sm:size-4" />
            Table QR Codes
          </Button>

          {/* Customer Menu Link */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => window.open('/menu?table=1', '_blank')}
            className="gap-1.5 h-8 sm:h-9 text-xs font-medium border border-border cursor-pointer shrink-0"
            title="Open Customer QR Menu in new tab"
          >
            <ExternalLink className="size-3.5" />
            Customer View
          </Button>

          {/* Scan / Import Menu Button */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setScanMenuOpen(true)}
            className="gap-1.5 h-8 sm:h-9 text-xs font-semibold border-orange-500/40 text-orange-600 dark:text-orange-400 hover:bg-orange-500/10 cursor-pointer shadow-sm shrink-0"
          >
            <ScanLine className="size-3.5 sm:size-4" />
            Scan Menu
          </Button>

          {/* Add Category Button */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAddCatOpen(true)}
            className="gap-1.5 h-8 sm:h-9 text-xs font-semibold cursor-pointer shrink-0"
          >
            <FolderPlus className="size-3.5 sm:size-4" />
            Add Category
          </Button>

          {/* Add Item Button */}
          <Button
            type="button"
            size="sm"
            onClick={openAddModal}
            className="gap-1.5 h-8 sm:h-9 text-xs font-semibold cursor-pointer shadow-sm shrink-0"
          >
            <Plus className="size-3.5 sm:size-4" />
            Add Item
          </Button>
        </div>
      </div>

      {/* Category tabs */}
      <Tabs value={selectedCategory} onValueChange={setSelectedCategory} className="w-full">
        <TabsList className="flex-wrap group-data-horizontal/tabs:h-auto h-auto! w-full justify-start gap-1.5 bg-transparent p-0">
          <TabsTrigger
            value="all"
            className="flex-none rounded-lg data-active:bg-primary data-active:text-primary-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground text-xs h-8 px-3 cursor-pointer border border-border/50"
          >
            All Items
            <span className="ml-1.5 opacity-70">({items.length})</span>
          </TabsTrigger>

          {categories.map((cat) => {
            const count = categoryCounts.get(cat.id) || 0

            return (
              <TabsTrigger
                key={cat.id}
                value={cat.id}
                className="flex-none rounded-lg data-active:bg-primary data-active:text-primary-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground text-xs h-8 px-3 cursor-pointer border border-border/50"
              >
                {cat.name}
                <span className="ml-1.5 opacity-70">({count})</span>
              </TabsTrigger>
            )
          })}
        </TabsList>
      </Tabs>

      {/* Menu items card table / list */}
      <Card className="border-border/60 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex flex-col items-center justify-center p-12 text-muted-foreground gap-3">
            <Loader2 className="size-6 animate-spin text-primary" />
            <p className="text-xs">Loading live menu from database...</p>
          </div>
        ) : filteredItems.length === 0 ? (
          /* Empty State */
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
            <div className="size-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-4">
              <UtensilsCrossed className="size-7" />
            </div>
            <h3 className="text-base font-semibold text-foreground">
              {search.trim() ? 'No Matching Items Found' : 'No Menu Items Added Yet'}
            </h3>
            <p className="text-xs text-muted-foreground max-w-sm mt-1 mb-5">
              {search.trim()
                ? `No items match "${search}". Try searching for another item or clear the filter.`
                : 'Your restaurant menu is currently empty. Click "Add Item" to add delicious dishes to your live menu.'}
            </p>
            {search.trim() ? (
              <Button variant="outline" size="sm" onClick={() => setSearch('')}>
                Clear Search Filter
              </Button>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setScanMenuOpen(true)}
                  className="gap-1.5 border-orange-500/40 text-orange-600 dark:text-orange-400 hover:bg-orange-500/10 cursor-pointer"
                >
                  <ScanLine className="size-4" />
                  Scan Menu (Photo / PDF / Doc)
                </Button>
                <Button
                  size="sm"
                  onClick={openAddModal}
                  className="gap-1.5 cursor-pointer"
                >
                  <Plus className="size-4" />
                  {categories.length === 0 ? 'Create First Category' : 'Add First Menu Item'}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="divide-y divide-border/50">
            {filteredItems.map((item) => (
              <div
                key={item.id}
                className={cn(
                  'flex items-center gap-2.5 sm:gap-4 px-3 sm:px-4 py-3 hover:bg-muted/30 transition-colors group',
                  !item.isAvailable && 'opacity-60 bg-muted/10'
                )}
              >
                {/* Veg / Non-Veg Indicator */}
                <div
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded-sm border-2',
                    item.isVeg ? 'border-success' : 'border-destructive'
                  )}
                  title={item.isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
                >
                  <div
                    className={cn(
                      'size-2 rounded-full',
                      item.isVeg ? 'bg-success' : 'bg-destructive'
                    )}
                  />
                </div>

                {/* Dish Photo Thumbnail */}
                {item.image && (
                  <div className="size-9 rounded-lg overflow-hidden shrink-0 border border-border/80 bg-muted/40 hidden sm:block">
                    <img
                      src={item.image}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="size-full object-cover"
                      onError={(e) => {
                        (e.currentTarget as HTMLElement).style.display = 'none'
                      }}
                    />
                  </div>
                )}

                {/* Name, Tag, Description */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                    <span className="text-sm font-semibold truncate max-w-full text-foreground">
                      {item.name}
                    </span>
                    {item.isSpicy && (
                      <Badge variant="outline" className="text-[10px] h-4 px-1 text-destructive border-destructive/30 gap-0.5">
                        <Flame className="size-2.5" />
                        Spicy
                      </Badge>
                    )}
                    {!item.isAvailable && (
                      <Badge variant="secondary" className="text-[10px] h-4 px-1.5 py-0 text-destructive bg-destructive/10 border border-destructive/20">
                        {item.missingIngredients && item.missingIngredients.length > 0
                          ? `Out of stock (${item.missingIngredients.slice(0, 2).join(', ')} missing)`
                          : 'Out of stock'}
                      </Badge>
                    )}
                    {item.isAvailable &&
                      item.maxServings !== null &&
                      item.maxServings !== undefined &&
                      item.maxServings <= 5 && (
                        <Badge variant="outline" className="text-[10px] h-4 px-1.5 py-0 text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10">
                          Only {item.maxServings} left
                        </Badge>
                      )}
                  </div>
                  {item.description && (
                    <p className="text-xs text-muted-foreground truncate mt-0.5">
                      {item.description}
                    </p>
                  )}
                </div>

                {/* Restaurant & Category badges */}
                <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                  {item.restaurantId && restaurantNameById.get(item.restaurantId) && (
                    <Badge
                      variant="secondary"
                      className="text-[11px] font-medium bg-primary/10 text-primary border border-primary/20 max-w-[140px] truncate"
                      title={restaurantNameById.get(item.restaurantId)}
                    >
                      <Store className="size-3 mr-1 shrink-0" />
                      <span className="truncate">{restaurantNameById.get(item.restaurantId)}</span>
                    </Badge>
                  )}
                  <Badge variant="outline" className="text-xs capitalize">
                    {item.category}
                  </Badge>
                </div>

                {/* Prep time */}
                <div className="hidden md:flex items-center gap-1 text-xs text-muted-foreground shrink-0">
                  <Clock className="size-3" />
                  {item.prepTime}m
                </div>

                {/* Price */}
                <div className="text-right shrink-0">
                  <span className="text-sm font-bold text-foreground">₹{item.price}</span>
                  {item.costPrice !== undefined && item.costPrice > 0 && (
                    <span className="block text-[10px] text-muted-foreground">
                      Cost: ₹{item.costPrice}
                    </span>
                  )}
                </div>

                {/* Toggle availability */}
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 cursor-pointer"
                  onClick={() => handleToggleAvailability(item)}
                  title={item.isAvailable ? 'Click to mark Out of Stock' : 'Click to mark Available'}
                >
                  {item.isAvailable ? (
                    <ToggleRight className="size-5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <ToggleLeft className="size-5 text-muted-foreground" />
                  )}
                </Button>

                {/* Actions (Recipe / Edit / Delete) */}
                <div className="flex items-center gap-0.5 sm:gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity shrink-0">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 cursor-pointer hover:text-amber-500"
                    onClick={() => openRecipeModal(item)}
                    title="Recipe / Raw Materials (BOM)"
                  >
                    <ChefHat className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 cursor-pointer hover:text-primary"
                    onClick={() => openEditModal(item)}
                    title="Edit Item"
                  >
                    <Edit2 className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 cursor-pointer hover:text-destructive"
                    onClick={() => handleDeleteItem(item.id, item.name)}
                    title="Delete Item"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* ─── ADD ITEM DIALOG ────────────────────────────────────── */}
      <Dialog open={addItemOpen} onOpenChange={setAddItemOpen}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add Menu Item</DialogTitle>
            <DialogDescription>
              Create a new dish or beverage. It will appear immediately in your restaurant menu.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateItem} className="space-y-4 py-2">
            {/* Restaurant Name (syncs to Customer Dashboard Search) */}
            <div className="space-y-1.5">
              <Label htmlFor="item-restaurant" className="text-xs font-medium">
                Restaurant Name *
              </Label>
              <select
                id="item-restaurant"
                value={selectedRestaurantId}
                onChange={(e) => setSelectedRestaurantId(e.target.value)}
                required
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {restaurants.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.cuisineType ? ` (${r.cuisineType})` : ''}
                  </option>
                ))}
                <option value="__new__">+ Add New Restaurant...</option>
              </select>

              {(selectedRestaurantId === '__new__' || restaurants.length === 0) && (
                <Input
                  id="new-restaurant-name"
                  value={newRestaurantName}
                  onChange={(e) => setNewRestaurantName(e.target.value)}
                  placeholder="Enter restaurant name (e.g. Spice Garden)"
                  required
                  className="h-9 text-sm mt-1.5"
                />
              )}
              <p className="text-[11px] text-muted-foreground">
                This restaurant name will appear in the Customer Dashboard search bar.
              </p>
            </div>

            {/* Item Name */}
            <div className="space-y-1.5">
              <Label htmlFor="item-name" className="text-xs font-medium">
                Item Name *
              </Label>
              <Input
                id="item-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Paneer Tikka Masala"
                required
                className="h-9 text-sm"
              />
            </div>

            {/* Category & Price */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="item-category" className="text-xs font-medium">
                  Category *
                </Label>
                <select
                  id="item-category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  required
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="item-price" className="text-xs font-medium">
                  Base Price (₹) *
                </Label>
                <Input
                  id="item-price"
                  type="number"
                  step="0.01"
                  min="0"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="249.00"
                  required
                  className="h-9 text-sm"
                />
              </div>
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <Label htmlFor="item-desc" className="text-xs font-medium">
                Description
              </Label>
              <Textarea
                id="item-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Fresh cottage cheese cubes cooked in rich tandoori gravy..."
                rows={2}
                className="text-xs resize-none"
              />
            </div>

            {/* Prep Time & Cost Price */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="item-preptime" className="text-xs font-medium">
                  Prep Time (minutes)
                </Label>
                <Input
                  id="item-preptime"
                  type="number"
                  min="1"
                  value={prepTime}
                  onChange={(e) => setPrepTime(e.target.value)}
                  placeholder="15"
                  className="h-9 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="item-cost" className="text-xs font-medium">
                  Cost Price (₹) <span className="text-muted-foreground font-normal">(Optional)</span>
                </Label>
                <Input
                  id="item-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  value={costPrice}
                  onChange={(e) => setCostPrice(e.target.value)}
                  placeholder="120.00"
                  className="h-9 text-sm"
                />
              </div>
            </div>

            {/* ── Dish Photo Upload & Image Address Section ── */}
            <div className="p-3 rounded-2xl border border-border bg-muted/20 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="font-bold text-foreground text-xs flex items-center gap-1.5">
                  <ImageIcon className="size-3.5 text-primary" />
                  Dish Photo (File Upload or Image URL)
                </label>
                {image && (
                  <button
                    type="button"
                    onClick={() => {
                      setImage('')
                      setImageLoadError(false)
                    }}
                    className="text-[11px] text-destructive hover:underline flex items-center gap-0.5 cursor-pointer"
                  >
                    <X className="size-3" />
                    Remove
                  </button>
                )}
              </div>

              {/* Hidden File Input */}
              <input
                type="file"
                ref={fileInputRef}
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleFileUpload}
                className="hidden"
              />

              {/* Upload Button + URL Input */}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploadingImage}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-3 text-xs font-bold gap-1.5 border-primary/40 text-primary hover:bg-primary/10 shrink-0 cursor-pointer"
                >
                  {uploadingImage ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Upload className="size-3.5" />
                  )}
                  <span>{uploadingImage ? 'Uploading...' : 'Upload File'}</span>
                </Button>

                <Input
                  placeholder="Or paste image address (e.g. https://.../photo.jpg)"
                  value={image}
                  onChange={(e) => {
                    setImage(e.target.value)
                    setImageLoadError(false)
                  }}
                  className="h-8 text-xs bg-background flex-1"
                />
              </div>

              {/* 1-Click Quick Preset Food Photos */}
              <div className="space-y-1">
                <span className="text-[10px] text-muted-foreground font-semibold block">
                  Quick Sample Photos (1-Tap):
                </span>
                <div className="flex flex-wrap gap-1">
                  {CURATED_FOOD_PHOTOS.map((food) => (
                    <button
                      key={food.name}
                      type="button"
                      onClick={() => {
                        setImage(food.url)
                        setImageLoadError(false)
                      }}
                      className="px-2 py-0.5 rounded-md text-[10px] font-medium border border-border bg-background hover:border-primary/50 text-foreground transition-all cursor-pointer"
                    >
                      + {food.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Image Preview Box */}
              {image && (
                <div className="relative rounded-xl border border-border overflow-hidden bg-background p-2 flex items-center gap-3 animate-in fade-in">
                  <div className="relative size-16 rounded-lg overflow-hidden shrink-0 border border-border/80 bg-muted/40">
                    <img
                      src={image}
                      alt="Preview"
                      referrerPolicy="no-referrer"
                      className="size-full object-cover"
                      onLoad={() => setImageLoadError(false)}
                      onError={() => setImageLoadError(true)}
                    />
                  </div>

                  <div className="flex-1 min-w-0">
                    {imageLoadError ? (
                      <div className="text-[11px] text-destructive space-y-0.5">
                        <p className="font-bold flex items-center gap-1">
                          <AlertCircle className="size-3" />
                          Image preview unavailable
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Link may be blocked or invalid. Use &quot;Upload File&quot; or choose a quick sample above.
                        </p>
                      </div>
                    ) : (
                      <div className="text-[11px] text-emerald-600 dark:text-emerald-400 space-y-0.5">
                        <p className="font-bold flex items-center gap-1">
                          <CheckCircle2 className="size-3 text-emerald-500" />
                          Image loaded successfully!
                        </p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          Ready for catalog and customer menu display.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Dietary Type & Spicy Options */}
            <div className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-muted/20">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                  <input
                    type="radio"
                    name="dietary"
                    checked={isVeg}
                    onChange={() => setIsVeg(true)}
                    className="text-success focus:ring-success"
                  />
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-full bg-success" />
                    Veg
                  </span>
                </label>

                <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                  <input
                    type="radio"
                    name="dietary"
                    checked={!isVeg}
                    onChange={() => setIsVeg(false)}
                    className="text-destructive focus:ring-destructive"
                  />
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-full bg-destructive" />
                    Non-Veg
                  </span>
                </label>
              </div>

              <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={isSpicy}
                  onChange={(e) => setIsSpicy(e.target.checked)}
                  className="rounded text-primary"
                />
                <span className="flex items-center gap-1">
                  <Flame className="size-3 text-destructive" />
                  Spicy
                </span>
              </label>
            </div>

            {/* ── Required Inventory / Raw Materials Mapping (Auto-Deduct on Prepare) ── */}
            {renderInventoryLinkSection({
              rows: newItemRecipe,
              setRows: setNewItemRecipe,
              error: recipeError,
              onClearError: () => setRecipeError(null),
            })}

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAddItemOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin mr-1.5" />
                    Saving...
                  </>
                ) : (
                  'Add to Menu'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ─── EDIT ITEM DIALOG ────────────────────────────────────── */}
      <Dialog open={editItemOpen} onOpenChange={setEditItemOpen}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Menu Item</DialogTitle>
            <DialogDescription>
              Update item specifications, price, or category.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleUpdateItem} className="space-y-4 py-2">
            {/* Restaurant Assignment */}
            <div className="space-y-1.5">
              <Label htmlFor="edit-restaurant" className="text-xs font-medium">
                Restaurant Name *
              </Label>
              <select
                id="edit-restaurant"
                value={editRestaurantId}
                onChange={(e) => setEditRestaurantId(e.target.value)}
                required
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {restaurants.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.cuisineType ? ` (${r.cuisineType})` : ''}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-muted-foreground">
                Links this dish to the selected restaurant on the Customer Dashboard &amp; menu.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-name" className="text-xs font-medium">
                Item Name *
              </Label>
              <Input
                id="edit-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="h-9 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="edit-category" className="text-xs font-medium">
                  Category *
                </Label>
                <select
                  id="edit-category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  required
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-price" className="text-xs font-medium">
                  Base Price (₹) *
                </Label>
                <Input
                  id="edit-price"
                  type="number"
                  step="0.01"
                  min="0"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  required
                  className="h-9 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-desc" className="text-xs font-medium">
                Description
              </Label>
              <Textarea
                id="edit-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                className="text-xs resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="edit-preptime" className="text-xs font-medium">
                  Prep Time (minutes)
                </Label>
                <Input
                  id="edit-preptime"
                  type="number"
                  min="1"
                  value={prepTime}
                  onChange={(e) => setPrepTime(e.target.value)}
                  className="h-9 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-cost" className="text-xs font-medium">
                  Cost Price (₹)
                </Label>
                <Input
                  id="edit-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  value={costPrice}
                  onChange={(e) => setCostPrice(e.target.value)}
                  placeholder="0.00"
                  className="h-9 text-sm"
                />
              </div>
            </div>

            {/* ── Dish Photo Upload & Image Address Section ── */}
            <div className="p-3 rounded-2xl border border-border bg-muted/20 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="font-bold text-foreground text-xs flex items-center gap-1.5">
                  <ImageIcon className="size-3.5 text-primary" />
                  Dish Photo (File Upload or Image URL)
                </label>
                {image && (
                  <button
                    type="button"
                    onClick={() => {
                      setImage('')
                      setImageLoadError(false)
                    }}
                    className="text-[11px] text-destructive hover:underline flex items-center gap-0.5 cursor-pointer"
                  >
                    <X className="size-3" />
                    Remove
                  </button>
                )}
              </div>

              {/* Hidden File Input */}
              <input
                type="file"
                ref={editFileInputRef}
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleFileUpload}
                className="hidden"
              />

              {/* Upload Button + URL Input */}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploadingImage}
                  onClick={() => editFileInputRef.current?.click()}
                  className="h-8 px-3 text-xs font-bold gap-1.5 border-primary/40 text-primary hover:bg-primary/10 shrink-0 cursor-pointer"
                >
                  {uploadingImage ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Upload className="size-3.5" />
                  )}
                  <span>{uploadingImage ? 'Uploading...' : 'Upload File'}</span>
                </Button>

                <Input
                  placeholder="Or paste image address (e.g. https://.../photo.jpg)"
                  value={image}
                  onChange={(e) => {
                    setImage(e.target.value)
                    setImageLoadError(false)
                  }}
                  className="h-8 text-xs bg-background flex-1"
                />
              </div>

              {/* 1-Click Quick Preset Food Photos */}
              <div className="space-y-1">
                <span className="text-[10px] text-muted-foreground font-semibold block">
                  Quick Sample Photos (1-Tap):
                </span>
                <div className="flex flex-wrap gap-1">
                  {CURATED_FOOD_PHOTOS.map((food) => (
                    <button
                      key={food.name}
                      type="button"
                      onClick={() => {
                        setImage(food.url)
                        setImageLoadError(false)
                      }}
                      className="px-2 py-0.5 rounded-md text-[10px] font-medium border border-border bg-background hover:border-primary/50 text-foreground transition-all cursor-pointer"
                    >
                      + {food.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Image Preview Box */}
              {image && (
                <div className="relative rounded-xl border border-border overflow-hidden bg-background p-2 flex items-center gap-3 animate-in fade-in">
                  <div className="relative size-16 rounded-lg overflow-hidden shrink-0 border border-border/80 bg-muted/40">
                    <img
                      src={image}
                      alt="Preview"
                      referrerPolicy="no-referrer"
                      className="size-full object-cover"
                      onLoad={() => setImageLoadError(false)}
                      onError={() => setImageLoadError(true)}
                    />
                  </div>

                  <div className="flex-1 min-w-0">
                    {imageLoadError ? (
                      <div className="text-[11px] text-destructive space-y-0.5">
                        <p className="font-bold flex items-center gap-1">
                          <AlertCircle className="size-3" />
                          Image preview unavailable
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Link may be blocked or invalid. Use &quot;Upload File&quot; or choose a quick sample above.
                        </p>
                      </div>
                    ) : (
                      <div className="text-[11px] text-emerald-600 dark:text-emerald-400 space-y-0.5">
                        <p className="font-bold flex items-center gap-1">
                          <CheckCircle2 className="size-3 text-emerald-500" />
                          Image loaded successfully!
                        </p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          Ready for catalog and customer menu display.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Dietary & Spicy */}
            <div className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-muted/20">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                  <input
                    type="radio"
                    name="edit-dietary"
                    checked={isVeg}
                    onChange={() => setIsVeg(true)}
                  />
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-full bg-success" />
                    Veg
                  </span>
                </label>

                <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                  <input
                    type="radio"
                    name="edit-dietary"
                    checked={!isVeg}
                    onChange={() => setIsVeg(false)}
                  />
                  <span className="flex items-center gap-1">
                    <span className="size-2 rounded-full bg-destructive" />
                    Non-Veg
                  </span>
                </label>
              </div>

              <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={isSpicy}
                  onChange={(e) => setIsSpicy(e.target.checked)}
                />
                <span className="flex items-center gap-1">
                  <Flame className="size-3 text-destructive" />
                  Spicy
                </span>
              </label>
            </div>

            {/* ── Required Inventory / Raw Materials Mapping (Auto-Deduct on Prepare) ── */}
            {renderInventoryLinkSection({
              rows: editItemRecipe,
              setRows: setEditItemRecipe,
              loading: editRecipeLoading,
              error: recipeError,
              onClearError: () => setRecipeError(null),
            })}

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditItemOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving || editRecipeLoading}>
                {saving ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin mr-1.5" />
                    Updating...
                  </>
                ) : (
                  'Save Changes'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ─── ADD / MANAGE CATEGORY DIALOG ────────────────────────── */}
      <Dialog
        open={addCatOpen}
        onOpenChange={(open) => {
          setAddCatOpen(open)
          if (!open) {
            setCatError(null)
            setConfirmDeleteCatId(null)
            setEditingCatId(null)
            setEditCatName('')
            setEditCatDescription('')
            setReassignTargetCatId('')
          }
        }}
      >
        <DialogContent className="sm:max-w-md max-h-[88vh] flex flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>Manage Menu Categories</DialogTitle>
            <DialogDescription>
              Create, edit, or delete menu categories from your menu.
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto pr-1 space-y-4">
            {catError && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertCircle className="size-4 shrink-0 mt-0.5" />
                <span>{catError}</span>
              </div>
            )}

            <form onSubmit={handleCreateCategory} className="space-y-3.5 py-1">
              <div className="space-y-1.5">
                <Label htmlFor="cat-name" className="text-xs font-medium">
                  Category Name *
                </Label>
                <Input
                  id="cat-name"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="e.g. Beverages, Desserts"
                  required
                  className="h-9 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cat-desc" className="text-xs font-medium">
                  Description <span className="text-muted-foreground font-normal">(Optional)</span>
                </Label>
                <Textarea
                  id="cat-desc"
                  value={catDescription}
                  onChange={(e) => setCatDescription(e.target.value)}
                  placeholder="Refreshing soft drinks, mocktails and fresh juices"
                  rows={2}
                  className="text-xs resize-none"
                />
              </div>

              <DialogFooter className="pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAddCatOpen(false)}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={saving}>
                  {saving ? (
                    <>
                      <Loader2 className="size-3.5 animate-spin mr-1.5" />
                      Creating...
                    </>
                  ) : (
                    'Create Category'
                  )}
                </Button>
              </DialogFooter>
            </form>

            {/* Existing Categories List with Edit & Delete Options */}
            {categories.length > 0 && (
              <div className="border-t border-border/70 pt-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <span>Existing Categories ({categories.length})</span>
                  <span className="font-normal normal-case text-right">Edit or delete</span>
                </div>

                <div className="space-y-2">
                {categories.map((cat) => {
                  const count = items.filter(
                    (i) => i.categoryId === cat.id || i.category.toLowerCase() === cat.name.toLowerCase()
                  ).length
                  const isEditing = editingCatId === cat.id
                  const isConfirming = confirmDeleteCatId === cat.id
                  const isDeleting = deletingCatId === cat.id
                  const isSavingCat = savingCatId === cat.id
                  const otherCategories = categories.filter((c) => c.id !== cat.id)

                  return (
                    <div
                      key={cat.id}
                      className="rounded-xl border border-border/70 bg-muted/25 p-3 text-xs space-y-2.5"
                    >
                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault()
                            handleUpdateCategory(cat)
                          }}
                          className="space-y-2"
                        >
                          <Input
                            value={editCatName}
                            onChange={(e) => setEditCatName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setEditingCatId(null)
                                setCatError(null)
                              }
                            }}
                            placeholder="Category name"
                            autoFocus
                            required
                            className="h-8 text-xs font-semibold bg-background"
                          />
                          <Input
                            value={editCatDescription}
                            onChange={(e) => setEditCatDescription(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setEditingCatId(null)
                                setCatError(null)
                              }
                            }}
                            placeholder="Description (optional)"
                            className="h-8 text-xs bg-background"
                          />
                          <div className="flex items-center justify-end gap-1.5 pt-0.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setEditingCatId(null)
                                setCatError(null)
                              }}
                              className="h-7 px-2.5 text-[11px] cursor-pointer"
                            >
                              Cancel
                            </Button>
                            <Button
                              type="submit"
                              size="sm"
                              disabled={!editCatName.trim() || isSavingCat}
                              className="h-7 px-3 text-[11px] font-bold cursor-pointer"
                            >
                              {isSavingCat ? (
                                <Loader2 className="size-3 animate-spin mr-1" />
                              ) : null}
                              Save
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-foreground truncate">{cat.name}</span>
                              <Badge
                                variant="outline"
                                className="text-[10px] h-4.5 px-1.5 font-mono text-muted-foreground"
                              >
                                {count} {count === 1 ? 'item' : 'items'}
                              </Badge>
                            </div>
                            {cat.description && (
                              <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                {cat.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {isConfirming && count === 0 ? (
                              <>
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  disabled={isDeleting}
                                  onClick={() => handleDeleteCategory(cat)}
                                  className="h-7 px-2.5 text-[11px] font-bold cursor-pointer"
                                >
                                  {isDeleting ? (
                                    <Loader2 className="size-3 animate-spin" />
                                  ) : (
                                    'Confirm'
                                  )}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeleteCatId(null)}
                                  className="size-7 cursor-pointer"
                                  title="Cancel delete"
                                >
                                  <X className="size-3.5" />
                                </Button>
                              </>
                            ) : !isConfirming ? (
                              <>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  disabled={Boolean(deletingCatId)}
                                  onClick={() => {
                                    setCatError(null)
                                    setConfirmDeleteCatId(null)
                                    setEditingCatId(cat.id)
                                    setEditCatName(cat.name)
                                    setEditCatDescription(cat.description || '')
                                  }}
                                  className="size-7 text-muted-foreground hover:text-primary hover:bg-primary/10 cursor-pointer"
                                  title={`Edit ${cat.name}`}
                                >
                                  <Edit2 className="size-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  disabled={Boolean(deletingCatId)}
                                  onClick={() => {
                                    setCatError(null)
                                    setEditingCatId(null)
                                    setConfirmDeleteCatId(cat.id)
                                    setReassignTargetCatId(otherCategories[0]?.id || '')
                                  }}
                                  className="size-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                                  title={`Delete ${cat.name}`}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteCatId(null)}
                                className="size-7 cursor-pointer"
                                title="Cancel"
                              >
                                <X className="size-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Safe inline options when deleting a category that still has items */}
                      {isConfirming && count > 0 && (
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-2">
                          <p className="text-[11px] font-medium text-foreground">
                            <strong>{cat.name}</strong> has {count} active {count === 1 ? 'dish' : 'dishes'}. Move dishes to another category or delete all:
                          </p>

                          {otherCategories.length > 0 && (
                            <div className="flex items-center gap-1.5">
                              <select
                                value={reassignTargetCatId}
                                onChange={(e) => setReassignTargetCatId(e.target.value)}
                                disabled={isDeleting}
                                className="flex-1 h-7 rounded-md border border-input bg-background px-2 text-[11px] font-medium"
                              >
                                {otherCategories.map((oc) => (
                                  <option key={oc.id} value={oc.id}>
                                    Move to: {oc.name}
                                  </option>
                                ))}
                              </select>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isDeleting || !reassignTargetCatId}
                                onClick={() =>
                                  handleDeleteCategory(cat, { reassignTo: reassignTargetCatId })
                                }
                                className="h-7 px-2.5 text-[11px] font-semibold shrink-0 cursor-pointer"
                              >
                                {isDeleting ? <Loader2 className="size-3 animate-spin" /> : 'Move & Delete'}
                              </Button>
                            </div>
                          )}

                          <div className="flex items-center justify-end gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              disabled={isDeleting}
                              onClick={() => handleDeleteCategory(cat, { force: true })}
                              className="h-7 px-2.5 text-[11px] font-bold cursor-pointer"
                            >
                              {isDeleting ? (
                                <Loader2 className="size-3 animate-spin mr-1" />
                              ) : null}
                              Delete Category &amp; {count} {count === 1 ? 'Item' : 'Items'}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {/* ─── RECIPE (BOM) DIALOG ──────────────────────────────────── */}
      <Dialog open={recipeOpen} onOpenChange={setRecipeOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ChefHat className="size-5 text-amber-500" />
              <span>Recipe & Raw Material Consumption</span>
            </DialogTitle>
            <DialogDescription>
              {recipeItem?.name ? (
                <span>
                  Configure ingredients used per serving of{' '}
                  <strong className="text-foreground">{recipeItem.name}</strong>. Stock will auto-deduct in real-time when prepared in Kitchen.
                </span>
              ) : (
                'Configure raw material consumption for this dish.'
              )}
            </DialogDescription>
          </DialogHeader>

          {recipeLoading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-muted-foreground text-sm">
              <Loader2 className="size-6 animate-spin text-primary" />
              <span>Loading recipe breakdown...</span>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1">
              <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground flex items-center justify-between">
                <span>
                  Ingredients per <strong>1 serving</strong>
                </span>
                <span className="text-[11px] font-mono bg-background px-2 py-0.5 rounded border">
                  Auto-Deducts on KDS &quot;Ready&quot;
                </span>
              </div>

              {recipeIngredients.length === 0 ? (
                <div className="text-center py-6 text-sm text-muted-foreground">
                  No custom ingredients configured yet.
                  <p className="text-xs text-muted-foreground/80 mt-1">
                    Select from Inventory / Raw Materials below so stock auto-deducts when prepared!
                  </p>
                </div>
              ) : (
                renderRecipeRows(recipeIngredients, setRecipeIngredients)
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full text-xs h-8 border-dashed gap-1.5"
                onClick={() => {
                  setRecipeIngredients((prev) => [...prev, createDefaultRecipeRow()])
                }}
              >
                <Plus className="size-3.5" /> Add Ingredient
              </Button>
            </div>
          )}

          <DialogFooter className="pt-3 border-t">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRecipeOpen(false)}
              disabled={recipeSaving}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleSaveRecipe}
              disabled={recipeSaving || recipeLoading}
              className="gap-1.5"
            >
              {recipeSaving ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Recipe (BOM)'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  )
}
