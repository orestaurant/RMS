'use client'

import { useState, useEffect } from 'react'
import {
  Shield,
  ShieldAlert,
  Zap,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Sliders,
  Lock,
  Unlock,
  Users,
} from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export function RolesPermissionsView() {
  const [matrix, setMatrix] = useState<Record<string, Record<string, boolean>>>({})
  const [definitions, setDefinitions] = useState<Record<string, any>>({})
  const [isBypassActive, setIsBypassActive] = useState(false)
  const [loading, setLoading] = useState(true)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  const fetchPermissions = async () => {
    try {
      setLoading(true)
      const res = await fetch('/api/admin/roles-permissions')
      const data = await res.json()
      if (data.success && data.data) {
        setMatrix(data.data.permissionsMatrix || {})
        setDefinitions(data.data.permissionDefinitions || {})
        setIsBypassActive(Boolean(data.data.isBranchManagerBypassActive))
      }
    } catch (err) {
      console.error('Error fetching permissions:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchPermissions()
  }, [])

  const handleTogglePermission = async (role: string, permission: string, currentVal: boolean) => {
    const key = `${role}_${permission}`
    setSavingKey(key)
    try {
      const res = await fetch('/api/admin/roles-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'TOGGLE_PERMISSION',
          role,
          permission,
          enabled: !currentVal,
        }),
      })
      const data = await res.json()
      if (data.success) {
        setMatrix((prev) => ({
          ...prev,
          [role]: {
            ...prev[role],
            [permission]: !currentVal,
          },
        }))
        setFeedback(`Permission '${permission}' for ${role} updated to ${!currentVal ? 'ALLOWED' : 'DISABLED'}`)
        setTimeout(() => setFeedback(null), 3000)
      }
    } catch (err) {
      console.error('Error toggling permission:', err)
    } finally {
      setSavingKey(null)
    }
  }

  const handleToggleBypass = async () => {
    try {
      const res = await fetch('/api/admin/roles-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SET_BRANCH_BYPASS',
          enabled: !isBypassActive,
        }),
      })
      const data = await res.json()
      if (data.success) {
        setIsBypassActive(!isBypassActive)
        setFeedback(
          !isBypassActive
            ? 'Manager Bypass ACTIVATED: Waiters can now apply discounts & penalties without PIN'
            : 'Manager Bypass DEACTIVATED: Strict manager verification restored'
        )
        setTimeout(() => setFeedback(null), 4000)
      }
    } catch (err) {
      console.error('Error toggling bypass:', err)
    }
  }

  const displayRoles = ['WAITER', 'STAFF', 'CHEF', 'MANAGER', 'ADMIN']
  const permissionsList = Object.keys(definitions)

  return (
    <div className="w-full min-w-0 space-y-5 sm:space-y-6">
      {feedback && (
        <div className="p-3.5 sm:p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <CheckCircle2 className="size-4 shrink-0" />
            <span className="font-semibold break-words">{feedback}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="text-xs underline shrink-0 cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Global Manager Bypass Banner */}
      <Card className="w-full min-w-0 p-4 sm:p-5 border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {isBypassActive ? (
                <Unlock className="size-5 text-amber-500 shrink-0" />
              ) : (
                <Lock className="size-5 text-muted-foreground shrink-0" />
              )}
              <h3 className="text-sm sm:text-base font-bold leading-snug">
                Emergency Manager Bypass (Branch Override)
              </h3>
              <Badge className={isBypassActive ? 'bg-amber-500 text-white shrink-0' : 'bg-muted text-muted-foreground shrink-0'}>
                {isBypassActive ? 'ACTIVE' : 'OFF'}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed break-words">
              When enabled, waitstaff can perform critical operations (applying discounts, non-payment penalties, and adding live batch dishes) without requiring a Manager's PIN. Useful during peak rush hours when the floor manager is busy.
            </p>
          </div>

          <Button
            onClick={handleToggleBypass}
            variant={isBypassActive ? 'destructive' : 'default'}
            className="w-full md:w-auto shrink-0 font-semibold gap-2 cursor-pointer"
          >
            {isBypassActive ? 'Turn Off Bypass' : 'Enable Branch Bypass'}
          </Button>
        </div>
      </Card>

      {/* Permissions Matrix */}
      <Card className="w-full min-w-0 border-border/80 overflow-hidden py-0 gap-0">
        <div className="p-4 bg-muted/40 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold flex items-start sm:items-center gap-2 leading-snug">
              <Sliders className="size-4 text-primary shrink-0 mt-0.5 sm:mt-0" />
              <span>Role-Based Access Control (RBAC) Permissions Matrix</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
              Click checkboxes to grant or restrict capabilities per role. All changes apply with zero database latency.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={fetchPermissions}
            disabled={loading}
            className="gap-1.5 text-xs w-full sm:w-auto shrink-0 cursor-pointer"
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        {loading && permissionsList.length === 0 ? (
          <div className="p-8 flex flex-col items-center justify-center gap-2 text-muted-foreground">
            <RefreshCw className="size-5 animate-spin text-primary" />
            <span className="text-xs font-medium">Loading permissions matrix...</span>
          </div>
        ) : permissionsList.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            No permission definitions found.
          </div>
        ) : (
          <>
            {/* Mobile & Small Tablet Card Layout (all roles visible without horizontal overflow) */}
            <div className="md:hidden divide-y divide-border/60">
              {permissionsList.map((perm) => {
                const def = definitions[perm] || { label: perm, description: '', riskLevel: 'low' }
                return (
                  <div key={perm} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-sm text-foreground leading-snug">{def.label}</p>
                        {def.description && (
                          <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{def.description}</p>
                        )}
                      </div>
                      <Badge
                        variant="outline"
                        className={`shrink-0 text-[10px] uppercase font-bold px-2 py-0.5 ${
                          def.riskLevel === 'high'
                            ? 'border-rose-500/30 text-rose-500 bg-rose-500/10'
                            : def.riskLevel === 'medium'
                            ? 'border-amber-500/30 text-amber-500 bg-amber-500/10'
                            : 'border-emerald-500/30 text-emerald-500 bg-emerald-500/10'
                        }`}
                      >
                        {def.riskLevel}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {displayRoles.map((role) => {
                        const isAllowed = Boolean(matrix[role]?.[perm])
                        const key = `${role}_${perm}`
                        const isSaving = savingKey === key
                        const isRestrictedRole = role === 'ADMIN'

                        return (
                          <label
                            key={role}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors select-none ${
                              isAllowed
                                ? 'border-primary/40 bg-primary/5 text-foreground'
                                : 'border-border/70 bg-muted/20 text-muted-foreground'
                            } ${isRestrictedRole || isSaving ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:bg-muted/40'}`}
                            title={isRestrictedRole ? 'Admin has all permissions by default' : `Toggle ${def.label} for ${role}`}
                          >
                            <span className="truncate">{role}</span>
                            <input
                              type="checkbox"
                              checked={isAllowed}
                              disabled={isRestrictedRole || isSaving}
                              onChange={() => handleTogglePermission(role, perm, isAllowed)}
                              className="size-4 shrink-0 rounded accent-primary cursor-pointer disabled:opacity-50"
                            />
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Desktop & Tablet Matrix Table */}
            <div className="hidden md:block w-full overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/30">
                  <TableRow>
                    <TableHead className="min-w-[240px]">Permission & Description</TableHead>
                    <TableHead className="w-24">Risk Level</TableHead>
                    {displayRoles.map((role) => (
                      <TableHead key={role} className="text-center font-bold">
                        {role}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {permissionsList.map((perm) => {
                    const def = definitions[perm] || { label: perm, description: '', riskLevel: 'low' }
                    return (
                      <TableRow key={perm} className="hover:bg-muted/20">
                        <TableCell className="whitespace-normal min-w-[240px]">
                          <p className="font-semibold text-xs text-foreground">{def.label}</p>
                          <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{def.description}</p>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={`text-[9px] uppercase font-bold px-1.5 py-0 ${
                              def.riskLevel === 'high'
                                ? 'border-rose-500/30 text-rose-500 bg-rose-500/10'
                                : def.riskLevel === 'medium'
                                ? 'border-amber-500/30 text-amber-500 bg-amber-500/10'
                                : 'border-emerald-500/30 text-emerald-500 bg-emerald-500/10'
                            }`}
                          >
                            {def.riskLevel}
                          </Badge>
                        </TableCell>
                        {displayRoles.map((role) => {
                          const isAllowed = Boolean(matrix[role]?.[perm])
                          const key = `${role}_${perm}`
                          const isSaving = savingKey === key
                          const isRestrictedRole = role === 'ADMIN' // Admins always have all permissions

                          return (
                            <TableCell key={role} className="text-center">
                              <input
                                type="checkbox"
                                checked={isAllowed}
                                disabled={isRestrictedRole || isSaving}
                                onChange={() => handleTogglePermission(role, perm, isAllowed)}
                                className="size-4 rounded accent-primary cursor-pointer disabled:opacity-50"
                                title={isRestrictedRole ? 'Admin has all permissions by default' : `Toggle ${def.label} for ${role}`}
                              />
                            </TableCell>
                          )
                        })}
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}
