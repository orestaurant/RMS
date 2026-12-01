'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import jsQR from 'jsqr'
import {
  Package,
  AlertTriangle,
  Boxes,
  Plus,
  Search,
  RefreshCw,
  QrCode,
  MapPin,
  Scale,
  MinusCircle,
  PlusCircle,
  Edit2,
  Trash2,
  Building,
  CheckCircle2,
  XCircle,
  AlertOctagon,
  ArrowUpDown,
  Filter,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Camera,
  FlipHorizontal,
  Loader2,
  ShieldAlert,
  Phone,
  UserPlus,
  Eye,
  EyeOff,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { RawMaterialQRModal } from '@/components/inventory/raw-material-qr-modal'
import { useAuthContext } from '@/hooks/useAuthContext'
import { cn } from '@/lib/utils'

export interface RawMaterialItem {
  id: string
  name: string
  sku: string
  quantity: number
  weight: number
  weightUnit: string
  location: string
  minThreshold: number
  qrCodeData?: string | null
  vendorId?: string | null
  vendorName?: string
  vendorPhone?: string
  vendorService?: string
  status: 'in-stock' | 'low-stock' | 'critical'
  vendor?: {
    id: string
    name: string
    email: string
    phone?: string
    service?: string
  } | null
  createdAt?: string
  updatedAt?: string
}

export interface VendorOption {
  id: string
  name: string
  email: string
  phone?: string
  service?: string
}

export interface RawMaterialsViewProps {
  initialRole?: string
}

function parseScannedRawMaterialInput(rawInput: string): {
  id?: string
  sku?: string
  name?: string
} {
  const trimmed = (rawInput || '').trim()
  if (!trimmed) return {}

  // 1. Try URL format (e.g. https://.../inventory?sku=RM-57884&product=Milk)
  try {
    const isFullUrl = trimmed.startsWith('http://') || trimmed.startsWith('https://')
    const urlObj = isFullUrl
      ? new URL(trimmed)
      : trimmed.startsWith('/') || trimmed.startsWith('?')
      ? new URL(`http://localhost${trimmed.startsWith('?') ? `/inventory${trimmed}` : trimmed}`)
      : null

    if (urlObj) {
      const sku = urlObj.searchParams.get('sku')?.trim() || undefined
      const id =
        urlObj.searchParams.get('id')?.trim() ||
        urlObj.searchParams.get('materialId')?.trim() ||
        undefined
      const name =
        urlObj.searchParams.get('product')?.trim() ||
        urlObj.searchParams.get('name')?.trim() ||
        undefined
      if (sku || id || name) {
        return { id, sku, name }
      }
    }
  } catch {
    // Not a URL
  }

  // 2. Try legacy JSON payload format
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object') {
        const id = typeof parsed.id === 'string' ? parsed.id.trim() : undefined
        const sku = typeof parsed.sku === 'string' ? parsed.sku.trim() : undefined
        const name = typeof parsed.name === 'string' ? parsed.name.trim() : undefined
        if (id || sku || name) return { id, sku, name }
      }
    } catch {
      // Invalid JSON
    }
  }

  // 3. Fallback: direct SKU or material name
  if (/^RM[-_A-Z0-9]+$/i.test(trimmed)) {
    return { sku: trimmed.toUpperCase() }
  }
  return { sku: trimmed, name: trimmed }
}

function playRawMaterialScanBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(740, ctx.currentTime)
    gain.gain.setValueAtTime(0.12, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.14)
  } catch {
    // Ignore audio errors
  }
}

export function RawMaterialsView({ initialRole }: RawMaterialsViewProps = {}) {
  const { auth, loading: authLoading } = useAuthContext()
  const resolvedRole = String(
    (!authLoading ? auth?.role : undefined) || initialRole || auth?.role || ''
  )
    .toUpperCase()
    .trim()
  const isChef = resolvedRole === 'CHEF'
  const roleReady = Boolean(resolvedRole) || !authLoading

  const [materials, setMaterials] = useState<RawMaterialItem[]>([])
  const [vendors, setVendors] = useState<VendorOption[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [stats, setStats] = useState({
    total: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    inStockCount: 0,
  })

  // Pagination
  const [page, setPage] = useState(1)
  const [limit, setLimit] = useState(10)
  const [totalPages, setTotalPages] = useState(1)
  const [totalFiltered, setTotalFiltered] = useState(0)

  // Filters
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'in-stock' | 'low-stock' | 'critical'>('all')
  const [selectedVendorFilter, setSelectedVendorFilter] = useState<string>('all')

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 200)
    return () => clearTimeout(timer)
  }, [search])

  // Reset to page 1 whenever search or filters change
  useEffect(() => {
    setPage(1)
  }, [debouncedSearch, statusFilter, selectedVendorFilter, limit])

  // Feedback banner
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'warning'
    message: string
  } | null>(null)

  const showFeedback = (type: 'success' | 'error' | 'warning', message: string) => {
    setFeedback({ type, message })
    setTimeout(() => {
      setFeedback((current) => (current?.message === message ? null : current))
    }, 4500)
  }

  // Modals
  const [isAddOpen, setIsAddOpen] = useState(false)
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isAddVendorOpen, setIsAddVendorOpen] = useState(false)
  const [activeMaterial, setActiveMaterial] = useState<RawMaterialItem | null>(null)
  const [qrModalItem, setQrModalItem] = useState<RawMaterialItem | null>(null)
  const [isQrOpen, setIsQrOpen] = useState(false)
  const [isScannerOpen, setIsScannerOpen] = useState(false)
  const [scannedProduct, setScannedProduct] = useState<RawMaterialItem | null>(null)
  const [manualScanInput, setManualScanInput] = useState('')
  const [scanLookupLoading, setScanLookupLoading] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>('environment')
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [adjustingId, setAdjustingId] = useState<string | null>(null)

  const scanVideoRef = useRef<HTMLVideoElement>(null)
  const scanCanvasRef = useRef<HTMLCanvasElement>(null)
  const scanAnimRef = useRef<number | null>(null)
  const scanStreamRef = useRef<MediaStream | null>(null)
  const deepLinkHandledRef = useRef(false)

  // Add / Edit Form State
  const [formName, setFormName] = useState('')
  const [formSku, setFormSku] = useState('')
  const [formQuantity, setFormQuantity] = useState<string>('50')
  const [formWeight, setFormWeight] = useState<string>('1')
  const [formWeightUnit, setFormWeightUnit] = useState<string>('kg')
  const [formLocation, setFormLocation] = useState('')
  const [formMinThreshold, setFormMinThreshold] = useState<string>('15')
  const [formVendorId, setFormVendorId] = useState('')
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})

  // Add Vendor Form State
  const [vendorFormName, setVendorFormName] = useState('')
  const [vendorFormPhone, setVendorFormPhone] = useState('')
  const [vendorFormService, setVendorFormService] = useState('')
  const [vendorFormEmail, setVendorFormEmail] = useState('')
  const [vendorFormPassword, setVendorFormPassword] = useState('')
  const [showVendorPassword, setShowVendorPassword] = useState(false)
  const [vendorSubmitting, setVendorSubmitting] = useState(false)
  const [vendorFormError, setVendorFormError] = useState<string | null>(null)

  // Fetch Vendors (shared for Admin & Chef)
  const fetchVendors = useCallback(async () => {
    try {
      const res = await fetch('/api/inventory/vendors')
      const json = await res.json()
      if (json.success && Array.isArray(json.data)) {
        setVendors(json.data)
      }
    } catch (err) {
      console.warn('Could not load vendors:', err)
    }
  }, [])

  const fetchAbortRef = useRef<AbortController | null>(null)

  // Fetch Materials
  const fetchMaterials = useCallback(async () => {
    fetchAbortRef.current?.abort()
    const controller = new AbortController()
    fetchAbortRef.current = controller

    try {
      const params = new URLSearchParams()
      if (debouncedSearch) params.set('search', debouncedSearch)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (selectedVendorFilter !== 'all') {
        params.set('vendorId', selectedVendorFilter)
      }
      params.set('page', String(page))
      params.set('limit', String(limit))

      const res = await fetch(`/api/inventory/raw-materials?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      const json = await res.json()
      if (json.success && Array.isArray(json.data)) {
        setMaterials(json.data)
        if (json.stats) {
          setStats(json.stats)
        }
        if (json.meta) {
          setTotalPages(json.meta.totalPages ?? 1)
          setTotalFiltered(json.meta.total ?? 0)
          // Clamp page if server returned fewer pages (e.g. after deleting items)
          if (json.meta.page > json.meta.totalPages && json.meta.totalPages > 0) {
            setPage(json.meta.totalPages)
          }
        }
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('Failed to fetch raw materials:', err)
        showFeedback('error', 'Failed to load raw material inventory')
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [debouncedSearch, statusFilter, selectedVendorFilter, isChef, page, limit])

  const matchesActiveFilters = useCallback(
    (item: RawMaterialItem) => {
      const q = debouncedSearch.toLowerCase().trim()
      if (q) {
        const matchesQuery =
          item.name.toLowerCase().includes(q) ||
          item.sku.toLowerCase().includes(q) ||
          item.location.toLowerCase().includes(q) ||
          (item.vendorName || item.vendor?.name || '').toLowerCase().includes(q) ||
          (item.vendorService || item.vendor?.service || '').toLowerCase().includes(q)
        if (!matchesQuery) return false
      }
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (selectedVendorFilter !== 'all' && item.vendorId !== selectedVendorFilter) {
        return false
      }
      return true
    },
    [debouncedSearch, statusFilter, selectedVendorFilter]
  )

  const updateStatsForChange = useCallback(
    (
      prevStatus: RawMaterialItem['status'] | null,
      nextStatus: RawMaterialItem['status'] | null
    ) => {
      if (prevStatus === nextStatus) return
      setStats((prev) => {
        const next = { ...prev }
        if (prevStatus === null && nextStatus !== null) next.total += 1
        if (prevStatus !== null && nextStatus === null) next.total = Math.max(0, next.total - 1)

        if (prevStatus === 'in-stock') next.inStockCount = Math.max(0, next.inStockCount - 1)
        if (prevStatus === 'low-stock') next.lowStockCount = Math.max(0, next.lowStockCount - 1)
        if (prevStatus === 'critical') next.outOfStockCount = Math.max(0, next.outOfStockCount - 1)

        if (nextStatus === 'in-stock') next.inStockCount += 1
        if (nextStatus === 'low-stock') next.lowStockCount += 1
        if (nextStatus === 'critical') next.outOfStockCount += 1
        return next
      })
    },
    []
  )

  useEffect(() => {
    if (!roleReady) return
    fetchVendors()
  }, [roleReady, fetchVendors])

  useEffect(() => {
    fetchMaterials()

    // Visibility-aware background sync so vendor restocks reflect in Inventory automatically
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchMaterials()
      }
    }, 10000)

    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchMaterials()
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocusOrVisible)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocusOrVisible)
    }

  return () => {
      clearInterval(interval)
      fetchAbortRef.current?.abort()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onFocusOrVisible)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocusOrVisible)
      }
    }
  }, [fetchMaterials])

  // Form Validation
  const validateForm = () => {
    const errors: Record<string, string> = {}
    if (!formName.trim()) errors.name = 'Raw material name is required'
    if (formQuantity === '' || isNaN(Number(formQuantity)) || Number(formQuantity) < 0) {
      errors.quantity = 'Quantity must be a non-negative number'
    }
    if (formWeight === '' || isNaN(Number(formWeight)) || Number(formWeight) <= 0) {
      errors.weight = 'Weight must be greater than 0'
    }
    if (!formLocation.trim()) errors.location = 'Warehouse / Rack location is required'
    if (formMinThreshold === '' || isNaN(Number(formMinThreshold)) || Number(formMinThreshold) < 0) {
      errors.minThreshold = 'Minimum threshold must be a valid number'
    }
    if (!formVendorId) {
      errors.vendorId = 'Assigned Vendor is required to enable automated restock alerts'
    }
    setFormErrors(errors)
    return Object.keys(errors).length === 0
  }

  // Open Add Vendor Dialog
  const handleOpenAddVendor = () => {
    setVendorFormName('')
    setVendorFormPhone('')
    setVendorFormService('')
    setVendorFormEmail('')
    setVendorFormPassword('')
    setShowVendorPassword(false)
    setVendorFormError(null)
    setIsAddVendorOpen(true)
  }

  // Submit Add Vendor
  const handleCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!vendorFormName.trim() || !vendorFormPhone.trim() || !vendorFormService.trim()) {
      setVendorFormError('Vendor name, phone number, and service category are required.')
      return
    }
    if (!vendorFormEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendorFormEmail.trim())) {
      setVendorFormError('Please enter a valid login email address.')
      return
    }
    if (!vendorFormPassword || vendorFormPassword.length < 6) {
      setVendorFormError('Login password must be at least 6 characters.')
      return
    }
    setVendorSubmitting(true)
    setVendorFormError(null)
    try {
      const res = await fetch('/api/inventory/vendors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: vendorFormName.trim(),
          phone: vendorFormPhone.trim(),
          service: vendorFormService.trim(),
          email: vendorFormEmail.trim().toLowerCase(),
          password: vendorFormPassword,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setVendorFormError(json.message || 'Failed to add vendor')
        return
      }
      const createdVendor = json.data as VendorOption
      setVendors((prev) => [...prev, createdVendor].sort((a, b) => a.name.localeCompare(b.name)))
      setFormVendorId(createdVendor.id)
      setIsAddVendorOpen(false)
      showFeedback(
        'success',
        `Vendor "${createdVendor.name}" (${createdVendor.service || 'Supplier'}) added and ready to assign.`
      )
    } catch (err: any) {
      setVendorFormError(err?.message || 'Network error adding vendor')
    } finally {
      setVendorSubmitting(false)
    }
  }

  // Open Add Dialog
  const handleOpenAdd = () => {
    setFormName('')
    setFormSku(`RM-${Date.now().toString().slice(-5)}`)
    setFormQuantity('20')
    setFormWeight('5')
    setFormWeightUnit('kg')
    setFormLocation('')
    setFormMinThreshold('10')
    setFormVendorId(vendors[0]?.id || '')
    setFormErrors({})
    setIsAddOpen(true)
  }

  // Submit Add Material
  const handleCreateMaterial = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!validateForm()) return

    setSubmitting(true)
    try {
      const res = await fetch('/api/inventory/raw-materials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formName.trim(),
          sku: formSku.trim() || undefined,
          quantity: Number(formQuantity),
          weight: Number(formWeight),
          weightUnit: formWeightUnit,
          location: formLocation.trim(),
          minThreshold: Number(formMinThreshold),
          vendorId: formVendorId,
        }),
      })

      const json = await res.json()
      if (!res.ok || !json.success) {
        showFeedback('error', json.message || 'Failed to create raw material')
        return
      }

      const createdItem = json.data as RawMaterialItem
      if (createdItem) {
        updateStatsForChange(null, createdItem.status)
        if (matchesActiveFilters(createdItem)) {
          setMaterials((prev) => [createdItem, ...prev])
        }
      }

      setIsAddOpen(false)
      const isLowStock = Number(formQuantity) <= Number(formMinThreshold)
      if (isLowStock) {
        showFeedback(
          'warning',
          `Created "${json.data.name}". Automated Low Stock & Vendor Restock alerts dispatched!`
        )
      } else {
        showFeedback('success', `Raw material "${json.data.name}" added successfully with unique QR code.`)
      }
    } catch (err: any) {
      showFeedback('error', err?.message || 'Network error creating material')
    } finally {
      setSubmitting(false)
    }
  }

  // Open Edit Dialog
  const handleOpenEdit = (material: RawMaterialItem) => {
    setActiveMaterial(material)
    setFormName(material.name)
    setFormSku(material.sku)
    setFormQuantity(String(material.quantity))
    setFormWeight(String(material.weight))
    setFormWeightUnit(material.weightUnit || 'kg')
    setFormLocation(material.location)
    setFormMinThreshold(String(material.minThreshold))
    setFormVendorId(material.vendorId || (vendors[0]?.id || ''))
    setFormErrors({})
    setIsEditOpen(true)
  }

  // Submit Edit Material
  const handleUpdateMaterial = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeMaterial || !validateForm()) return

    setSubmitting(true)
    try {
      const payload: Record<string, unknown> = {
        name: formName.trim(),
        quantity: Number(formQuantity),
        weight: Number(formWeight),
        weightUnit: formWeightUnit,
        location: formLocation.trim(),
        minThreshold: Number(formMinThreshold),
        vendorId: formVendorId,
      }

      const res = await fetch(`/api/inventory/raw-materials/${activeMaterial.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const json = await res.json()
      if (!res.ok || !json.success) {
        showFeedback('error', json.message || 'Failed to update material')
        return
      }

      const updatedItem = json.data as RawMaterialItem
      if (updatedItem) {
        updateStatsForChange(activeMaterial.status, updatedItem.status)
        setMaterials((prev) =>
          matchesActiveFilters(updatedItem)
            ? prev.map((m) => (m.id === updatedItem.id ? updatedItem : m))
            : prev.filter((m) => m.id !== updatedItem.id)
        )
      }

      setIsEditOpen(false)
      if (json.alertResult?.triggered) {
        showFeedback(
          'warning',
          isChef
            ? `Stock for "${json.data.name}" dropped below minimum threshold.`
            : `Stock dropped below threshold! Automated low-inventory notification sent to Vendor.`
        )
      } else {
        showFeedback('success', `Updated "${json.data.name}" successfully.`)
      }
    } catch (err: any) {
      showFeedback('error', err?.message || 'Network error updating material')
    } finally {
      setSubmitting(false)
    }
  }

  // Quick Stock Adjust (+1 or -1)
  const handleQuickAdjust = async (material: RawMaterialItem, delta: number) => {
    const newQty = Math.max(0, material.quantity + delta)
    if (newQty === material.quantity) return

    const nextOptimisticStatus: RawMaterialItem['status'] =
      newQty === 0 ? 'critical' : newQty <= material.minThreshold ? 'low-stock' : 'in-stock'

    setAdjustingId(material.id)
    try {
      // Optimistic update
      setMaterials((prev) =>
        prev.map((m) =>
          m.id === material.id
            ? {
                ...m,
                quantity: newQty,
                status: nextOptimisticStatus,
              }
            : m
        )
      )

      const res = await fetch(`/api/inventory/raw-materials/${material.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adjustDelta: delta }),
      })

      const json = await res.json()
      if (json.success && json.data) {
        const updatedItem = json.data as RawMaterialItem
        updateStatsForChange(material.status, updatedItem.status)
        setMaterials((prev) =>
          matchesActiveFilters(updatedItem)
            ? prev.map((m) => (m.id === updatedItem.id ? updatedItem : m))
            : prev.filter((m) => m.id !== updatedItem.id)
        )
        setScannedProduct((prev) => (prev && prev.id === updatedItem.id ? updatedItem : prev))
        if (json.alertResult?.triggered) {
          showFeedback(
            'warning',
            isChef
              ? `⚠️ Low Stock Triggered! "${material.name}" is now at ${newQty}.`
              : `⚠️ Low Stock Triggered! "${material.name}" is now at ${newQty}. Vendor alerted automatically.`
          )
        }
      } else {
        showFeedback('error', json.message || 'Failed to adjust stock')
        fetchMaterials()
      }
    } catch (err) {
      showFeedback('error', 'Failed to adjust stock')
      fetchMaterials()
    } finally {
      setAdjustingId(null)
    }
  }

  // Delete Material
  const handleDeleteMaterial = async (id: string, name: string) => {
    if (isChef) return
    if (!confirm(`Are you sure you want to delete raw material "${name}"?`)) return
    const targetItem = materials.find((m) => m.id === id) || null
    try {
      const res = await fetch(`/api/inventory/raw-materials/${id}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (json.success) {
        if (targetItem) {
          updateStatsForChange(targetItem.status, null)
        }
        setMaterials((prev) => prev.filter((m) => m.id !== id))
        showFeedback('success', `Deleted "${name}".`)
      } else {
        showFeedback('error', json.message || 'Failed to delete')
      }
    } catch (err) {
      showFeedback('error', 'Error deleting raw material')
    }
  }

  // Open QR modal
  const handleOpenQR = (material: RawMaterialItem) => {
    if (isChef) return
    setQrModalItem(material)
    setIsQrOpen(true)
  }

  const stopScanCamera = useCallback(() => {
    if (scanAnimRef.current) {
      cancelAnimationFrame(scanAnimRef.current)
      scanAnimRef.current = null
    }
    if (scanStreamRef.current) {
      scanStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {}
      })
      scanStreamRef.current = null
    }
    if (scanVideoRef.current) {
      scanVideoRef.current.srcObject = null
    }
    setCameraActive(false)
  }, [])

  const resolveScannedMaterial = useCallback(
    async (rawCode: string) => {
      const parsed = parseScannedRawMaterialInput(rawCode)
      if (!parsed.id && !parsed.sku && !parsed.name) {
        setScanError('Unrecognized QR code. Scan a raw material label or enter its SKU.')
        return
      }

      setScanLookupLoading(true)
      setScanError(null)

      try {
        // 1. Fast local match in loaded materials
        const skuLower = parsed.sku?.toLowerCase()
        const nameLower = parsed.name?.toLowerCase()
        let found =
          materials.find(
            (m) =>
              (parsed.id && m.id === parsed.id) ||
              (skuLower && m.sku.toLowerCase() === skuLower) ||
              (nameLower && m.name.toLowerCase() === nameLower)
          ) || null

        // 2. Fallback to live API lookup (handles filtered lists or direct QR URL visits)
        if (!found && parsed.id) {
          const res = await fetch(`/api/inventory/raw-materials/${encodeURIComponent(parsed.id)}`, {
            cache: 'no-store',
          })
          const json = await res.json().catch(() => null)
          if (res.ok && json?.success && json.data) {
            const d = json.data
            const qty = Number(d.quantity)
            const threshold = Number(d.minThreshold)
            found = {
              ...d,
              vendorName: d.vendor?.name || 'Unassigned',
              status: qty === 0 ? 'critical' : qty <= threshold ? 'low-stock' : 'in-stock',
            }
          }
        }

        if (!found && (parsed.sku || parsed.name)) {
          const queryTerm = parsed.sku || parsed.name || ''
          const res = await fetch(
            `/api/inventory/raw-materials?search=${encodeURIComponent(queryTerm)}`,
            { cache: 'no-store' }
          )
          const json = await res.json().catch(() => null)
          if (res.ok && json?.success && Array.isArray(json.data) && json.data.length > 0) {
            found =
              json.data.find(
                (m: RawMaterialItem) =>
                  (skuLower && m.sku.toLowerCase() === skuLower) ||
                  (nameLower && m.name.toLowerCase() === nameLower)
              ) || json.data[0]
          }
        }

        if (!found) {
          setScanError(
            `No raw material found for ${parsed.sku || parsed.name || parsed.id}.`
          )
          return
        }

        playRawMaterialScanBeep()
        stopScanCamera()
        setScannedProduct(found)
        setManualScanInput(found.sku)
      } catch (err: any) {
        setScanError(err?.message || 'Failed to look up scanned product')
      } finally {
        setScanLookupLoading(false)
      }
    },
    [materials, stopScanCamera]
  )

  const startScanCamera = useCallback(async () => {
    stopScanCamera()
    setCameraError(null)
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Camera is not supported on this browser or device.')
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: cameraFacing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      })
      scanStreamRef.current = stream

      const video = scanVideoRef.current
      if (video) {
        video.srcObject = stream
        video.setAttribute('playsinline', 'true')
        await video.play()
        setCameraActive(true)

        const canvas = scanCanvasRef.current
        const ctx = canvas?.getContext('2d', { willReadFrequently: true })
        const tick = () => {
          if (!scanVideoRef.current || !scanStreamRef.current) return
          if (
            canvas &&
            ctx &&
            scanVideoRef.current.readyState === scanVideoRef.current.HAVE_ENOUGH_DATA
          ) {
            canvas.width = scanVideoRef.current.videoWidth
            canvas.height = scanVideoRef.current.videoHeight
            ctx.drawImage(scanVideoRef.current, 0, 0, canvas.width, canvas.height)
            try {
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height)
              const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'attemptBoth',
              })
              if (decoded?.data) {
                resolveScannedMaterial(decoded.data)
                return
              }
            } catch {
              // Ignore single-frame decode errors
            }
          }
          scanAnimRef.current = requestAnimationFrame(tick)
        }
        scanAnimRef.current = requestAnimationFrame(tick)
      }
    } catch (err: any) {
      const msg =
        err?.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access or enter/scan SKU manually below.'
          : err?.message || 'Could not start camera.'
      setCameraError(msg)
      setCameraActive(false)
    }
  }, [cameraFacing, resolveScannedMaterial, stopScanCamera])

  useEffect(() => {
    if (isScannerOpen && !scannedProduct && !scanLookupLoading) {
      startScanCamera()
    } else {
      stopScanCamera()
    }
    return () => stopScanCamera()
  }, [isScannerOpen, scannedProduct, scanLookupLoading, startScanCamera, stopScanCamera])

  // Auto-open scanned product details when visited via QR URL (?sku=...&product=...)
  useEffect(() => {
    if (deepLinkHandledRef.current || typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const skuParam = params.get('sku')
    const idParam = params.get('id') || params.get('materialId')
    if (!skuParam && !idParam) return

    deepLinkHandledRef.current = true
    setIsScannerOpen(true)
    resolveScannedMaterial(window.location.search)

    params.delete('sku')
    params.delete('product')
    params.delete('id')
    params.delete('materialId')
    const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`
    window.history.replaceState({}, '', cleanUrl)
  }, [resolveScannedMaterial])

  const handleOpenScanner = () => {
    setScannedProduct(null)
    setScanError(null)
    setCameraError(null)
    setManualScanInput('')
    setIsScannerOpen(true)
  }

  // Pagination page-number list (max 5 visible, with ellipsis gaps represented as -1)
  const pageNumbers = useMemo(() => {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)
    const pages: number[] = []
    if (page <= 4) {
      pages.push(1, 2, 3, 4, 5, -1, totalPages)
    } else if (page >= totalPages - 3) {
      pages.push(1, -1, totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages)
    } else {
      pages.push(1, -1, page - 1, page, page + 1, -1, totalPages)
    }
    return pages
  }, [page, totalPages])

  return (
    <div className="flex flex-1 flex-col gap-3.5 p-3.5 md:p-5 max-w-7xl mx-auto w-full">
      {/* Feedback Alert Toast / Banner */}
      {feedback && (
        <div
          className={cn(
            'flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm shadow-xs transition-all animate-in fade-in slide-in-from-top-2',
            feedback.type === 'success' &&
              'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400',
            feedback.type === 'warning' &&
              'bg-amber-500/15 border-amber-500/30 text-amber-800 dark:text-amber-300 font-medium',
            feedback.type === 'error' &&
              'bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-400'
          )}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' && <CheckCircle2 className="size-4 shrink-0" />}
            {feedback.type === 'warning' && <AlertTriangle className="size-4 shrink-0 text-amber-600 animate-pulse" />}
            {feedback.type === 'error' && <XCircle className="size-4 shrink-0" />}
            <span>{feedback.message}</span>
          </div>
          <button
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Header section */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight">Raw Material Inventory</h1>
            {!isChef && (
              <Badge
                variant="outline"
                className="text-[11px] h-5 px-2 gap-1.5 bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/25 font-medium"
              >
                <span className="size-1.5 rounded-full bg-orange-500 animate-pulse" />
                Live Auto-Alerts
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {isChef
              ? 'Update kitchen raw material stock levels and monitor thresholds.'
              : 'Track raw ingredients, QR labels, and automated low-stock vendor alerts.'}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handleOpenScanner}
            className="h-8 px-2.5 text-xs gap-1.5 border-orange-500/30 text-orange-600 hover:bg-orange-500/10 dark:text-orange-400"
          >
            <QrCode className="size-3.5" />
            Scan QR
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setRefreshing(true)
              fetchMaterials()
            }}
            disabled={refreshing}
            className="h-8 px-2.5 text-xs gap-1.5"
          >
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleOpenAddVendor}
            className="h-8 px-2.5 text-xs gap-1.5"
          >
            <UserPlus className="size-3.5" />
            Add Vendor
          </Button>
          <Button
            onClick={handleOpenAdd}
            size="sm"
            className="h-8 px-3 text-xs gap-1.5 bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-700 hover:to-amber-700 text-white font-semibold shadow-xs"
          >
            <Plus className="size-3.5" />
            Add Raw Material
          </Button>
        </div>
      </div>

      {/* Compact & Elegant Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {/* Total Raw Materials */}
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={cn(
            'group text-left rounded-xl border bg-card/80 px-4 py-3 shadow-xs transition-all hover:shadow-sm hover:border-primary/35 cursor-pointer',
            statusFilter === 'all' ? 'border-primary/40 ring-1 ring-primary/15' : 'border-border/70'
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Total Raw Materials
              </p>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-xl font-bold tracking-tight text-foreground">{stats.total}</span>
                <span className="text-[11px] text-muted-foreground truncate">
                  {stats.inStockCount} healthy
                </span>
              </div>
            </div>
            <div className="p-2 rounded-xl bg-primary/10 text-primary shrink-0 group-hover:scale-105 transition-transform">
              <Boxes className="size-4" />
            </div>
          </div>
        </button>

        {/* Low Stock Items */}
        <button
          type="button"
          onClick={() => setStatusFilter('low-stock')}
          className={cn(
            'group text-left rounded-xl border px-4 py-3 shadow-xs transition-all hover:shadow-sm cursor-pointer',
            stats.lowStockCount > 0
              ? 'border-amber-500/40 bg-gradient-to-br from-amber-500/10 to-transparent'
              : 'border-border/70 bg-card/80 hover:border-amber-500/35',
            statusFilter === 'low-stock' && 'ring-1 ring-amber-500/40'
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                Low Stock
              </p>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-xl font-bold tracking-tight text-amber-600 dark:text-amber-400">
                  {stats.lowStockCount}
                </span>
                <span className="text-[11px] text-muted-foreground truncate">
                  Below threshold
                </span>
              </div>
            </div>
            <div
              className={cn(
                'p-2 rounded-xl shrink-0 group-hover:scale-105 transition-transform',
                stats.lowStockCount > 0
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 animate-pulse'
                  : 'bg-muted/80 text-muted-foreground'
              )}
            >
              <AlertTriangle className="size-4" />
            </div>
          </div>
        </button>

        {/* Out of Stock Items */}
        <button
          type="button"
          onClick={() => setStatusFilter('critical')}
          className={cn(
            'group text-left rounded-xl border px-4 py-3 shadow-xs transition-all hover:shadow-sm cursor-pointer',
            stats.outOfStockCount > 0
              ? 'border-rose-500/40 bg-gradient-to-br from-rose-500/10 to-transparent'
              : 'border-border/70 bg-card/80 hover:border-rose-500/35',
            statusFilter === 'critical' && 'ring-1 ring-rose-500/40'
          )}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                Out of Stock
              </p>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-xl font-bold tracking-tight text-rose-600 dark:text-rose-400">
                  {stats.outOfStockCount}
                </span>
                <span className="text-[11px] text-muted-foreground truncate">
                  Restock required
                </span>
              </div>
            </div>
            <div
              className={cn(
                'p-2 rounded-xl shrink-0 group-hover:scale-105 transition-transform',
                stats.outOfStockCount > 0
                  ? 'bg-rose-500/20 text-rose-600 dark:text-rose-400'
                  : 'bg-muted/80 text-muted-foreground'
              )}
            >
              <AlertOctagon className="size-4" />
            </div>
          </div>
        </button>
      </div>

      {/* Sleek Filter & Search Toolbar */}
      <div className="rounded-xl border border-border/70 bg-card/80 p-2.5 shadow-xs">
        <div className="flex flex-col md:flex-row gap-2 items-stretch md:items-center justify-between">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            <Input
              placeholder={
                isChef
                  ? 'Search material, SKU, or location...'
                  : 'Search material, SKU, location, or vendor...'
              }
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-8 text-xs bg-background/80"
            />
          </div>

          {/* Segmented Status Filter Tabs */}
          <div className="inline-flex items-center gap-1 rounded-lg bg-muted/60 p-0.5 border border-border/50 flex-wrap">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={cn(
                'h-7 px-2.5 rounded-md text-[11px] font-semibold transition-all cursor-pointer',
                statusFilter === 'all'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              All ({stats.total})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('in-stock')}
              className={cn(
                'h-7 px-2.5 rounded-md text-[11px] font-semibold transition-all cursor-pointer',
                statusFilter === 'in-stock'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shadow-xs'
                  : 'text-emerald-600/80 dark:text-emerald-400/80 hover:text-emerald-600'
              )}
            >
              In Stock ({stats.inStockCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('low-stock')}
              className={cn(
                'h-7 px-2.5 rounded-md text-[11px] font-semibold transition-all cursor-pointer',
                statusFilter === 'low-stock'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 shadow-xs'
                  : 'text-amber-600/80 dark:text-amber-400/80 hover:text-amber-600'
              )}
            >
              Low ({stats.lowStockCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('critical')}
              className={cn(
                'h-7 px-2.5 rounded-md text-[11px] font-semibold transition-all cursor-pointer',
                statusFilter === 'critical'
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 shadow-xs'
                  : 'text-rose-600/80 dark:text-rose-400/80 hover:text-rose-600'
              )}
            >
              Critical ({stats.outOfStockCount})
            </button>
          </div>

          {/* Vendor Filter Dropdown */}
          {vendors.length > 0 && (
            <select
              value={selectedVendorFilter}
              onChange={(e) => setSelectedVendorFilter(e.target.value)}
              aria-label="Filter by Assigned Vendor"
              className="h-8 px-2.5 rounded-md border border-input bg-background text-xs font-medium focus:outline-hidden focus:ring-1 focus:ring-ring"
            >
              <option value="all">All Vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}{v.service ? ` (${v.service})` : ''}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Raw Materials Table */}
      <Card className="border border-border/70 overflow-hidden shadow-xs rounded-xl">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/40">
              <TableRow>
                <TableHead className="font-semibold text-xs">Material / SKU</TableHead>
                <TableHead className="font-semibold text-xs">Stock Status</TableHead>
                <TableHead className="font-semibold text-xs">Quantity</TableHead>
                <TableHead className="font-semibold text-xs">Specification</TableHead>
                <TableHead className="font-semibold text-xs">Location</TableHead>
                <TableHead className="font-semibold text-xs">Min Threshold</TableHead>
                <TableHead className="font-semibold text-xs whitespace-nowrap">Vendor &amp; Service</TableHead>
                <TableHead className="font-semibold text-xs text-center">Quick Adjust</TableHead>
                <TableHead className="font-semibold text-xs text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={9} className="py-4">
                      <div className="h-6 rounded bg-muted/60 shimmer w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : materials.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-12 text-muted-foreground">
                    <Package className="size-10 mx-auto text-muted-foreground/40 mb-2" />
                    <p className="font-medium text-sm">No raw materials found</p>
                    <p className="text-xs mt-1">
                      {search || statusFilter !== 'all'
                        ? 'Try clearing your search or status filters'
                        : isChef
                        ? 'No raw materials are currently available in inventory.'
                        : 'Click "Add Raw Material" above to track warehouse inventory.'}
                    </p>
                  </TableCell>
                </TableRow>
              ) : (
                materials.map((item) => {
                  const isLow = item.status === 'low-stock'
                  const isCritical = item.status === 'critical'
                  const isAdjusting = adjustingId === item.id

                  return (
                    <TableRow
                      key={item.id}
                      className={cn(
                        'hover:bg-muted/30 transition-colors',
                        isCritical && 'bg-rose-500/5',
                        isLow && 'bg-amber-500/5'
                      )}
                    >
                      {/* Name & SKU */}
                      <TableCell>
                        <div className="flex flex-col">
                          <span className="font-semibold text-sm text-foreground">{item.name}</span>
                          <span className="font-mono text-xs text-muted-foreground">{item.sku}</span>
                        </div>
                      </TableCell>

                      {/* Visual Stock Status Badge */}
                      <TableCell>
                        {isCritical ? (
                          <Badge variant="destructive" className="text-[11px] gap-1 px-2 py-0.5">
                            <AlertOctagon className="size-3" />
                            Critical / Out
                          </Badge>
                        ) : isLow ? (
                          <Badge
                            variant="outline"
                            className="text-[11px] gap-1 px-2 py-0.5 bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30 font-medium"
                          >
                            <AlertTriangle className="size-3" />
                            Low Stock
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="text-[11px] gap-1 px-2 py-0.5 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                          >
                            <CheckCircle2 className="size-3" />
                            In Stock
                          </Badge>
                        )}
                      </TableCell>

                      {/* Quantity */}
                      <TableCell>
                        <span
                          className={cn(
                            'font-bold text-sm',
                            isCritical && 'text-rose-600',
                            isLow && 'text-amber-600'
                          )}
                        >
                          {item.quantity}
                        </span>
                      </TableCell>

                      {/* Weight / Spec */}
                      <TableCell>
                        <span className="text-xs text-muted-foreground font-medium">
                          {item.weight} {item.weightUnit}
                        </span>
                      </TableCell>

                      {/* Location */}
                      <TableCell>
                        <div className="flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="size-3.5 text-primary shrink-0" />
                          <span className="truncate max-w-[150px]">{item.location}</span>
                        </div>
                      </TableCell>

                      {/* Min Threshold */}
                      <TableCell>
                        <span className="text-xs font-mono font-medium">{item.minThreshold}</span>
                      </TableCell>

                      {/* Assigned Vendor, Service & Phone */}
                      <TableCell className="min-w-[160px] max-w-[220px]">
                        {(() => {
                          const vName = item.vendorName || item.vendor?.name || 'Unassigned'
                          const vPhone = item.vendorPhone || item.vendor?.phone || ''
                          const vService = item.vendorService || item.vendor?.service || ''
                          const needsReorder = isLow || isCritical
                          return (
                            <div className="flex flex-col gap-0.5 leading-tight">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={cn(
                                    'text-xs font-semibold truncate',
                                    needsReorder ? 'text-amber-700 dark:text-amber-300' : 'text-foreground'
                                  )}
                                >
                                  {vName}
                                </span>
                                {vService && (
                                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                    {vService}
                                  </span>
                                )}
                              </div>
                              {vPhone && (
                                <a
                                  href={`tel:${vPhone}`}
                                  className={cn(
                                    'inline-flex items-center gap-1 text-[11px] font-medium hover:underline w-fit',
                                    needsReorder
                                      ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                      : 'text-primary'
                                  )}
                                >
                                  <Phone className="size-3 shrink-0" />
                                  {vPhone}
                                </a>
                              )}
                            </div>
                          )
                        })()}
                      </TableCell>

                      {/* Quick Stock Adjust (+ / -) */}
                      <TableCell className="text-center">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleQuickAdjust(item, -1)}
                            disabled={isAdjusting || item.quantity <= 0}
                            title="Decrement stock (-1)"
                            className="size-7 text-muted-foreground hover:text-rose-600 hover:bg-rose-500/10"
                          >
                            <MinusCircle className="size-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleQuickAdjust(item, 1)}
                            disabled={isAdjusting}
                            title="Increment stock (+1)"
                            className="size-7 text-muted-foreground hover:text-emerald-600 hover:bg-emerald-500/10"
                          >
                            <PlusCircle className="size-4" />
                          </Button>
                        </div>
                      </TableCell>

                      {/* Actions */}
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {!isChef && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleOpenQR(item)}
                              className="h-8 gap-1 text-xs px-2.5 font-medium border-orange-500/30 text-orange-600 hover:bg-orange-500/10 dark:text-orange-400"
                              title="View & Print QR Code Label"
                            >
                              <QrCode className="size-3.5" />
                              QR Label
                            </Button>
                          )}

                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleOpenEdit(item)}
                            className="size-8 text-muted-foreground hover:text-foreground"
                            title={isChef ? 'Update stock' : 'Edit raw material'}
                          >
                            <Edit2 className="size-3.5" />
                          </Button>

                          {!isChef && (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDeleteMaterial(item.id, item.name)}
                              className="size-8 text-muted-foreground hover:text-rose-600"
                              title="Delete raw material"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      {/* -- Pagination Controls -- */}
      {!loading && totalFiltered > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-1">
          {/* Left: showing info + per-page selector */}
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span>
              Showing{' '}
              <span className="font-semibold text-foreground">
                {Math.min((page - 1) * limit + 1, totalFiltered)}�{Math.min(page * limit, totalFiltered)}
              </span>{' '}
              of{' '}
              <span className="font-semibold text-foreground">{totalFiltered}</span>{' '}
              {totalFiltered === 1 ? 'item' : 'items'}
            </span>
            <div className="flex items-center gap-1.5">
              <span className="hidden sm:inline">Rows:</span>
              <select
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                aria-label="Rows per page"
                className="h-7 px-2 rounded-md border border-input bg-background text-xs font-medium focus:outline-hidden focus:ring-1 focus:ring-ring"
              >
                {[10, 20, 50].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Right: page navigation */}
          {totalPages > 1 && (
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="size-7"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                aria-label="Previous page"
              >
                <ChevronLeft className="size-3.5" />
              </Button>

              {pageNumbers.map((n, idx) =>
                n === -1 ? (
                  <span key={`ellipsis-${idx}`} className="px-1 text-xs text-muted-foreground select-none">�</span>
                ) : (
                  <Button
                    key={n}
                    variant={n === page ? 'default' : 'outline'}
                    size="icon"
                    className={cn(
                      'size-7 text-xs font-semibold',
                      n === page && 'bg-orange-600 hover:bg-orange-700 text-white border-transparent'
                    )}
                    onClick={() => setPage(n)}
                    aria-label={`Page ${n}`}
                    aria-current={n === page ? 'page' : undefined}
                  >
                    {n}
                  </Button>
                )
              )}

              <Button
                variant="outline"
                size="icon"
                className="size-7"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                aria-label="Next page"
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          )}
        </div>
      )}

      {/* ADD RAW MATERIAL MODAL */}
      <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
        <DialogContent className="max-w-lg p-6 bg-card">
          <DialogHeader>
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-orange-500/10 text-orange-600 shrink-0">
                <Package className="size-5" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold">Add Raw Material</DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Register new warehouse inventory. QR code and automated vendor alert thresholds are generated automatically.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <form onSubmit={handleCreateMaterial} className="space-y-4 my-2">
            {/* Name */}
            <div className="space-y-1.5">
              <div className="h-5 flex items-center">
                <Label className="text-xs font-semibold">
                  Material Name <span className="text-rose-500">*</span>
                </Label>
              </div>
              <Input
                placeholder="e.g. Refined Cooking Oil, Basmati Rice, Whole Milk"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className={cn('h-9 text-sm', formErrors.name && 'border-rose-500')}
              />
              {formErrors.name && <p className="text-[11px] text-rose-500">{formErrors.name}</p>}
            </div>

            {/* SKU and Location */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">SKU / Item Code</Label>
                </div>
                <Input
                  placeholder="Auto-generated if blank"
                  value={formSku}
                  onChange={(e) => setFormSku(e.target.value)}
                  className="h-9 text-sm font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Location <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <Input
                  placeholder="e.g. Warehouse A - Rack 4 - Bin 2"
                  value={formLocation}
                  onChange={(e) => {
                    setFormLocation(e.target.value)
                    if (formErrors.location) {
                      setFormErrors((prev) => ({ ...prev, location: '' }))
                    }
                  }}
                  className={cn('h-9 text-sm', formErrors.location && 'border-rose-500')}
                />
                {formErrors.location && <p className="text-[11px] text-rose-500">{formErrors.location}</p>}
              </div>
            </div>

            {/* Quantity, Weight and Unit */}
            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-5 space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Current Quantity <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Count"
                  value={formQuantity}
                  onChange={(e) => setFormQuantity(e.target.value)}
                  className={cn('h-9 text-sm', formErrors.quantity && 'border-rose-500')}
                />
                {formErrors.quantity && <p className="text-[11px] text-rose-500">{formErrors.quantity}</p>}
              </div>

              <div className="col-span-4 space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Unit Weight <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Value"
                  value={formWeight}
                  onChange={(e) => setFormWeight(e.target.value)}
                  className={cn('h-9 text-sm', formErrors.weight && 'border-rose-500')}
                />
                {formErrors.weight && <p className="text-[11px] text-rose-500">{formErrors.weight}</p>}
              </div>

              <div className="col-span-3 space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">Unit</Label>
                </div>
                <div className="relative">
                  <select
                    value={formWeightUnit}
                    onChange={(e) => setFormWeightUnit(e.target.value)}
                    aria-label="Unit of measure"
                    className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-3 pr-7 text-sm font-medium shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="kg">kg</option>
                    <option value="g">g</option>
                    <option value="L">L</option>
                    <option value="ml">ml</option>
                    <option value="pcs">pcs</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                </div>
              </div>
            </div>

            {/* Min Threshold & Vendor Dropdown */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Low-Stock Threshold <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <Input
                  type="number"
                  min="1"
                  step="any"
                  placeholder="e.g. 10"
                  value={formMinThreshold}
                  onChange={(e) => setFormMinThreshold(e.target.value)}
                  className={cn('h-9 text-sm', formErrors.minThreshold && 'border-rose-500')}
                />
                <p className="text-[11px] text-muted-foreground">
                  Alerts vendor when stock drops below this
                </p>
                {formErrors.minThreshold && <p className="text-[11px] text-rose-500">{formErrors.minThreshold}</p>}
              </div>

              <div className="space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Assigned Vendor <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <div className="relative">
                  <select
                    value={formVendorId}
                    onChange={(e) => setFormVendorId(e.target.value)}
                    aria-label="Assigned Vendor"
                    className={cn(
                      'h-9 w-full appearance-none rounded-md border border-input bg-background pl-3 pr-8 text-sm font-normal shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                      formErrors.vendorId && 'border-rose-500'
                    )}
                  >
                    <option value="">Select Vendor...</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}{v.service ? ` · ${v.service}` : ''}{v.phone ? ` (${v.phone})` : ''}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                </div>
                <div className="flex items-center justify-between">
                  <p className="text-[11px] text-muted-foreground">
                    Receives low-stock restock alerts
                  </p>
                  <button
                    type="button"
                    onClick={handleOpenAddVendor}
                    className="text-[11px] font-semibold text-orange-600 hover:underline cursor-pointer"
                  >
                    + New Vendor
                  </button>
                </div>
                {formErrors.vendorId && <p className="text-[11px] text-rose-500">{formErrors.vendorId}</p>}
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsAddOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={submitting}
                className="bg-orange-600 hover:bg-orange-700 text-white font-medium shadow-sm"
              >
                {submitting ? 'Creating & Generating QR...' : 'Add Material'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* EDIT RAW MATERIAL MODAL */}
      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="max-w-lg p-6 bg-card">
          <DialogHeader>
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-orange-500/10 text-orange-600 shrink-0">
                <Package className="size-5" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold">
                  {isChef ? 'Update Stock' : 'Edit Raw Material'}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  {isChef
                    ? 'Update stock counts and material thresholds.'
                    : 'Update inventory counts, warehouse rack location, or assigned vendor.'}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <form onSubmit={handleUpdateMaterial} className="space-y-4 my-2">
            {/* Name */}
            <div className="space-y-1.5">
              <div className="h-5 flex items-center">
                <Label className="text-xs font-semibold">
                  Material Name <span className="text-rose-500">*</span>
                </Label>
              </div>
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className="h-9 text-sm"
              />
            </div>

            {/* SKU and Location */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">SKU</Label>
                </div>
                <Input value={formSku} disabled className="h-9 text-sm font-mono bg-muted" />
              </div>
              <div className="space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Location <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <Input
                  placeholder="e.g. Warehouse A - Rack 4 - Bin 2"
                  value={formLocation}
                  onChange={(e) => {
                    setFormLocation(e.target.value)
                    if (formErrors.location) {
                      setFormErrors((prev) => ({ ...prev, location: '' }))
                    }
                  }}
                  className={cn('h-9 text-sm', formErrors.location && 'border-rose-500')}
                />
                {formErrors.location && <p className="text-[11px] text-rose-500">{formErrors.location}</p>}
              </div>
            </div>

            {/* Quantity, Weight and Unit */}
            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-5 space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Quantity <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  value={formQuantity}
                  onChange={(e) => setFormQuantity(e.target.value)}
                  className="h-9 text-sm"
                />
              </div>
              <div className="col-span-4 space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Unit Weight <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  value={formWeight}
                  onChange={(e) => setFormWeight(e.target.value)}
                  className="h-9 text-sm"
                />
              </div>
              <div className="col-span-3 space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">Unit</Label>
                </div>
                <div className="relative">
                  <select
                    value={formWeightUnit}
                    onChange={(e) => setFormWeightUnit(e.target.value)}
                    aria-label="Unit of measure"
                    className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-3 pr-7 text-sm font-medium shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="kg">kg</option>
                    <option value="g">g</option>
                    <option value="L">L</option>
                    <option value="ml">ml</option>
                    <option value="pcs">pcs</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                </div>
              </div>
            </div>

            {/* Min Threshold & Vendor */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="h-5 flex items-center">
                  <Label className="text-xs font-semibold">
                    Low-Stock Threshold <span className="text-rose-500">*</span>
                  </Label>
                </div>
                <Input
                  type="number"
                  min="1"
                  step="any"
                  value={formMinThreshold}
                  onChange={(e) => setFormMinThreshold(e.target.value)}
                  className="h-9 text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <div className="h-5 flex items-center justify-between">
                  <Label className="text-xs font-semibold">
                    Assigned Vendor <span className="text-rose-500">*</span>
                  </Label>
                  <button
                    type="button"
                    onClick={handleOpenAddVendor}
                    className="text-[11px] font-semibold text-orange-600 hover:underline cursor-pointer"
                  >
                    + New Vendor
                  </button>
                </div>
                <div className="relative">
                  <select
                    value={formVendorId}
                    onChange={(e) => setFormVendorId(e.target.value)}
                    aria-label="Assigned Vendor"
                    className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-3 pr-8 text-sm font-normal shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="">Select Vendor...</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}{v.service ? ` · ${v.service}` : ''}{v.phone ? ` (${v.phone})` : ''}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                </div>
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsEditOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={submitting}
                className="bg-orange-600 hover:bg-orange-700 text-white font-medium shadow-sm"
              >
                {submitting ? 'Saving...' : 'Save Changes'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ADD VENDOR & SERVICE MODAL (Admin & Chef) */}
      <Dialog open={isAddVendorOpen} onOpenChange={setIsAddVendorOpen}>
        <DialogContent className="max-w-md p-6 bg-card">
          <DialogHeader>
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-orange-500/10 text-orange-600 shrink-0">
                <UserPlus className="size-5" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold">Add Vendor &amp; Service</DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Register vendor contact details and service category for low-stock alerts.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <form onSubmit={handleCreateVendor} className="space-y-3.5 my-2">
            {vendorFormError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
                {vendorFormError}
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Vendor Name <span className="text-rose-500">*</span>
              </Label>
              <Input
                placeholder="e.g. Sharma Dairy / Fresh Farm Produce"
                value={vendorFormName}
                onChange={(e) => setVendorFormName(e.target.value)}
                className="h-9 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Phone Number <span className="text-rose-500">*</span>
              </Label>
              <Input
                type="tel"
                placeholder="e.g. +91 98765 43210"
                value={vendorFormPhone}
                onChange={(e) => setVendorFormPhone(e.target.value)}
                className="h-9 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Service / Supply Category <span className="text-rose-500">*</span>
              </Label>
              <Input
                placeholder="e.g. Vegetables, Dairy & Milk, Gas, Packaging"
                value={vendorFormService}
                onChange={(e) => setVendorFormService(e.target.value)}
                className="h-9 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Login Email <span className="text-rose-500">*</span>
              </Label>
              <Input
                type="email"
                placeholder="vendor@example.com"
                value={vendorFormEmail}
                onChange={(e) => setVendorFormEmail(e.target.value)}
                className="h-9 text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Login Password <span className="text-rose-500">*</span>
              </Label>
              <div className="relative">
                <Input
                  type={showVendorPassword ? 'text' : 'password'}
                  placeholder="Min 6 characters"
                  value={vendorFormPassword}
                  onChange={(e) => setVendorFormPassword(e.target.value)}
                  className="h-9 pr-9 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowVendorPassword((prev) => !prev)}
                  aria-label={showVendorPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showVendorPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Vendor uses this email &amp; password to log into the Vendor Dashboard.
              </p>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsAddVendorOpen(false)}
                disabled={vendorSubmitting}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={vendorSubmitting}
                className="bg-orange-600 hover:bg-orange-700 text-white font-medium shadow-sm"
              >
                {vendorSubmitting ? 'Adding Vendor...' : 'Save Vendor'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* QR CODE PREVIEW & PRINT MODAL */}
      {!isChef && (
        <RawMaterialQRModal
          isOpen={isQrOpen}
          onClose={() => setIsQrOpen(false)}
          material={qrModalItem}
        />
      )}

      {/* RAW MATERIAL QR SCANNER & LIVE PRODUCT INSPECTION MODAL */}
      <Dialog
        open={isScannerOpen}
        onOpenChange={(open) => {
          setIsScannerOpen(open)
          if (!open) {
            stopScanCamera()
            setScannedProduct(null)
            setScanError(null)
          }
        }}
      >
        <DialogContent className="max-w-md p-5 bg-card">
          <canvas ref={scanCanvasRef} className="hidden" />
          <DialogHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-orange-500/10 text-orange-600 dark:text-orange-400 shrink-0">
                  <QrCode className="size-5" />
                </div>
                <div>
                  <DialogTitle className="text-base font-bold">
                    {scannedProduct ? 'Scanned Product Details' : 'Scan Raw Material QR'}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground">
                    {scannedProduct
                      ? 'Live warehouse product details & quick stock controls'
                      : 'Point camera at QR label or scan with a handheld scanner'}
                  </DialogDescription>
                </div>
              </div>
              {!scannedProduct && cameraActive && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() =>
                    setCameraFacing((prev) => (prev === 'environment' ? 'user' : 'environment'))
                  }
                  title="Switch camera"
                  className="size-8 shrink-0"
                >
                  <FlipHorizontal className="size-4" />
                </Button>
              )}
            </div>
          </DialogHeader>

          {scannedProduct ? (
            <div className="space-y-3.5 my-1">
              <div className="rounded-xl border border-border/70 bg-muted/30 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-foreground">{scannedProduct.name}</h3>
                    <span className="font-mono text-xs text-muted-foreground">
                      {scannedProduct.sku}
                    </span>
                  </div>
                  {scannedProduct.status === 'critical' ? (
                    <Badge variant="destructive" className="text-[11px] gap-1">
                      <AlertOctagon className="size-3" />
                      Critical / Out
                    </Badge>
                  ) : scannedProduct.status === 'low-stock' ? (
                    <Badge
                      variant="outline"
                      className="text-[11px] gap-1 bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30"
                    >
                      <AlertTriangle className="size-3" />
                      Low Stock
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="text-[11px] gap-1 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                    >
                      <CheckCircle2 className="size-3" />
                      In Stock
                    </Badge>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs pt-2 border-t border-border/50">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Scale className="size-3.5 text-primary shrink-0" />
                    <span>
                      <strong className="text-foreground">Live Stock:</strong>{' '}
                      {scannedProduct.quantity} ({scannedProduct.weight} {scannedProduct.weightUnit})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <MapPin className="size-3.5 text-primary shrink-0" />
                    <span className="truncate">
                      <strong className="text-foreground">Location:</strong> {scannedProduct.location}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <ShieldAlert className="size-3.5 text-amber-500 shrink-0" />
                    <span>
                      <strong className="text-foreground">Min Threshold:</strong>{' '}
                      {scannedProduct.minThreshold}
                    </span>
                  </div>
                  {!isChef && (
                    <div className="flex items-center gap-1.5 text-muted-foreground truncate">
                      <Building className="size-3.5 text-primary shrink-0" />
                      <span className="truncate">
                        <strong className="text-foreground">Vendor:</strong>{' '}
                        {scannedProduct.vendorName || scannedProduct.vendor?.name || 'Unassigned'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Quick Stock Adjust inside scanned product card */}
                <div className="flex items-center justify-between pt-2 border-t border-border/50">
                  <span className="text-xs font-medium text-muted-foreground">Quick Stock Adjust</span>
                  <div className="inline-flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleQuickAdjust(scannedProduct, -1)}
                      disabled={adjustingId === scannedProduct.id || scannedProduct.quantity <= 0}
                      className="h-7 px-2 text-xs gap-1"
                    >
                      <MinusCircle className="size-3.5 text-rose-500" />
                      -1
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleQuickAdjust(scannedProduct, 1)}
                      disabled={adjustingId === scannedProduct.id}
                      className="h-7 px-2 text-xs gap-1"
                    >
                      <PlusCircle className="size-3.5 text-emerald-500" />
                      +1
                    </Button>
                  </div>
                </div>
              </div>

              <DialogFooter className="gap-2 sm:justify-between">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setScannedProduct(null)
                    setScanError(null)
                    setManualScanInput('')
                  }}
                  className="text-xs gap-1.5"
                >
                  <Camera className="size-3.5" />
                  Scan Another
                </Button>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const target = scannedProduct
                      setIsScannerOpen(false)
                      handleOpenEdit(target)
                    }}
                    className="text-xs gap-1.5 bg-orange-600 hover:bg-orange-700 text-white"
                  >
                    <Edit2 className="size-3.5" />
                    {isChef ? 'Update Stock' : 'Edit Product'}
                  </Button>
                </div>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-3 my-1">
              {/* Live Camera Preview */}
              <div className="relative rounded-xl border border-dashed border-orange-500/40 bg-black/90 overflow-hidden min-h-[220px] flex items-center justify-center">
                <video
                  ref={scanVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={cn(
                    'w-full h-[220px] object-cover',
                    !cameraActive && 'hidden'
                  )}
                />
                {cameraActive ? (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="size-40 rounded-xl border-2 border-orange-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                  </div>
                ) : scanLookupLoading ? (
                  <div className="p-5 text-center space-y-2">
                    <Loader2 className="size-8 mx-auto text-orange-500 animate-spin" />
                    <p className="text-xs text-muted-foreground">
                      Looking up scanned product...
                    </p>
                  </div>
                ) : (
                  <div className="p-5 text-center space-y-2">
                    <Camera className="size-8 mx-auto text-muted-foreground/70" />
                    <p className="text-xs text-muted-foreground max-w-xs">
                      {cameraError || 'Starting camera...'}
                    </p>
                    {cameraError && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={startScanCamera}
                        className="h-7 text-xs"
                      >
                        Retry Camera
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* Manual / USB Handheld Scanner Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  resolveScannedMaterial(manualScanInput)
                }}
                className="space-y-1.5"
              >
                <Label htmlFor="manual-qr-sku" className="text-xs font-semibold">
                  USB Scanner / Manual SKU Lookup
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="manual-qr-sku"
                    placeholder="Scan or type SKU (e.g. RM-57884)..."
                    value={manualScanInput}
                    onChange={(e) => setManualScanInput(e.target.value)}
                    className="h-9 text-xs font-mono"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={scanLookupLoading || !manualScanInput.trim()}
                    className="h-9 px-3 text-xs bg-orange-600 hover:bg-orange-700 text-white shrink-0"
                  >
                    {scanLookupLoading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      'Inspect'
                    )}
                  </Button>
                </div>
              </form>

              {scanError && (
                <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
                  {scanError}
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
