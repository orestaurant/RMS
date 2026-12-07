import { cookies } from 'next/headers'
import { TopNavbar } from '@/components/layout/top-navbar'
import { MenuManagement } from '@/components/menu/menu-management'
import { SESSION_COOKIE_NAME, verifyJWT, normalizeRole } from '@/lib/auth'

export default async function MenuPage() {
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value
  const payload = token ? await verifyJWT(token).catch(() => null) : null
  const initialRole = normalizeRole(payload?.role)
  const isChef = initialRole === 'CHEF'

  return (
    <>
      <TopNavbar
        title="Menu Management"
        subtitle={
          isChef
            ? 'Availability · Prep Time · Dish Ingredients'
            : 'Categories · Items · Variants'
        }
      />
      <MenuManagement initialRole={initialRole} />
    </>
  )
}
