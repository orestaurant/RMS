import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getRequestActor, resolveChefAssignedRestaurant } from '@/lib/admin-auth'
import {
  invalidateAllMenuCaches,
  updateCachedItemAvailability,
  updateCachedMenuItem,
  removeCachedMenuItem,
} from '@/lib/menu-cache'
import {
  evaluateSingleMenuItemStock,
  getRecipeForDish,
  normalizeRecipeIngredients,
  type RecipeIngredient,
} from '@/lib/inventory-deduction'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params

    const item = await prisma.menuItem.findUnique({
      where: { id, deletedAt: null },
      include: {
        category: true,
        variants: { where: { deletedAt: null } },
      },
    })

    if (!item) {
      return NextResponse.json(
        { success: false, message: 'Menu item not found' },
        { status: 404 }
      )
    }

    return NextResponse.json({
      success: true,
      data: {
        id: item.id,
        name: item.name,
        description: item.description || '',
        categoryId: item.categoryId,
        restaurantId: item.restaurantId,
        category: item.category?.name || 'Uncategorized',
        price: Number(item.basePrice),
        costPrice: item.costPrice ? Number(item.costPrice) : undefined,
        image: item.imageUrl || '',
        isVeg: item.isVegetarian,
        isVegan: item.isVegan,
        isSpicy: item.isSpicy,
        isAvailable: item.isAvailable,
        prepTime: item.preparationTimeMinutes || 15,
        allergens: item.allergens || '',
        variants:
          item.variants?.map((v) => ({
            id: v.id,
            name: v.name,
            price: Number(v.priceModifier || 0),
          })) || [],
        recipe: getRecipeForDish(item.name, (item.metadata as any)?.recipe),
      },
    })
  } catch (error: any) {
    console.error('Error fetching menu item:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to fetch menu item' },
      { status: 500 }
    )
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const actor = await getRequestActor(request)
    const body = await request.json().catch(() => null)

    if (!body) {
      return NextResponse.json(
        { success: false, message: 'Invalid request body' },
        { status: 400 }
      )
    }

    if (actor?.isChef) {
      const chefForbiddenFields = [
        'name',
        'description',
        'categoryId',
        'price',
        'basePrice',
        'costPrice',
        'isVeg',
        'isVegetarian',
        'isVegan',
        'isSpicy',
        'imageUrl',
        'image',
        'restaurantId',
        'restaurantName',
        'recipe',
      ]
      const attemptedForbidden = chefForbiddenFields.filter((field) => body[field] !== undefined)
      if (attemptedForbidden.length > 0) {
        return NextResponse.json(
          {
            success: false,
            message: 'Forbidden: Chefs can only update dish availability and preparation time',
          },
          { status: 403 }
        )
      }

      if (
        body.isAvailable === undefined &&
        body.prepTime === undefined &&
        body.preparationTimeMinutes === undefined
      ) {
        return NextResponse.json(
          { success: false, message: 'Provide isAvailable or prepTime to update' },
          { status: 400 }
        )
      }
    }

    const data: any = {}

    if (body.name !== undefined) data.name = String(body.name).trim()
    if (body.description !== undefined) data.description = body.description ? String(body.description).trim() : null
    if (body.categoryId !== undefined) data.categoryId = String(body.categoryId)
    if (body.price !== undefined || body.basePrice !== undefined) {
      const price = parseFloat(body.price ?? body.basePrice)
      if (!isNaN(price) && price >= 0) data.basePrice = price
    }
    if (body.costPrice !== undefined) {
      data.costPrice = body.costPrice ? parseFloat(body.costPrice) : null
    }
    if (body.isAvailable !== undefined) data.isAvailable = Boolean(body.isAvailable)
    if (body.isVeg !== undefined || body.isVegetarian !== undefined) {
      data.isVegetarian = Boolean(body.isVegetarian ?? body.isVeg)
    }
    if (body.isVegan !== undefined) data.isVegan = Boolean(body.isVegan)
    if (body.isSpicy !== undefined) data.isSpicy = Boolean(body.isSpicy)
    if (body.prepTime !== undefined || body.preparationTimeMinutes !== undefined) {
      const parsedPrep = parseInt(String(body.prepTime ?? body.preparationTimeMinutes), 10)
      if (!Number.isFinite(parsedPrep) || parsedPrep < 1 || parsedPrep > 480) {
        return NextResponse.json(
          { success: false, message: 'Preparation time must be between 1 and 480 minutes' },
          { status: 400 }
        )
      }
      data.preparationTimeMinutes = parsedPrep
    }
    if (body.imageUrl !== undefined || body.image !== undefined) {
      const imgVal = body.imageUrl !== undefined ? body.imageUrl : body.image
      data.imageUrl = imgVal ? String(imgVal).trim() : null
    }

    let normalizedRecipe: RecipeIngredient[] | undefined
    let stockEval: Awaited<ReturnType<typeof evaluateSingleMenuItemStock>> | null = null

    const needsExistingItem =
      Boolean(actor?.isChef) ||
      body.recipe !== undefined ||
      body.restaurantId !== undefined ||
      body.restaurantName !== undefined

    const existing = needsExistingItem
      ? await prisma.menuItem.findUnique({
          where: { id, deletedAt: null },
          select: {
            id: true,
            name: true,
            organizationId: true,
            restaurantId: true,
            categoryId: true,
            isAvailable: true,
            metadata: true,
          },
        })
      : null

    if (needsExistingItem && !existing) {
      return NextResponse.json(
        { success: false, message: 'Menu item not found' },
        { status: 404 }
      )
    }

    if (actor?.isChef && existing) {
      const assigned = await resolveChefAssignedRestaurant(actor.userId)
      if (assigned.restaurantId && existing.restaurantId !== assigned.restaurantId) {
        return NextResponse.json(
          {
            success: false,
            message: 'Forbidden: You can only manage dishes assigned to your restaurant',
          },
          { status: 403 }
        )
      }
    }

    // Reassign menu item (and scope its category) to target restaurant when requested
    if (body.restaurantId !== undefined || body.restaurantName !== undefined) {
      let targetRestaurant: { id: string; organizationId: string } | null = null

      if (body.restaurantId && String(body.restaurantId).trim()) {
        targetRestaurant = await prisma.restaurant.findFirst({
          where: { id: String(body.restaurantId).trim(), deletedAt: null },
          select: { id: true, organizationId: true },
        })
      } else if (body.restaurantName && String(body.restaurantName).trim()) {
        targetRestaurant = await prisma.restaurant.findFirst({
          where: {
            name: { equals: String(body.restaurantName).trim(), mode: 'insensitive' },
            deletedAt: null,
          },
          select: { id: true, organizationId: true },
        })
      }

      if (!targetRestaurant) {
        return NextResponse.json(
          { success: false, message: 'Selected restaurant not found' },
          { status: 404 }
        )
      }

      data.restaurantId = targetRestaurant.id
      data.organizationId = targetRestaurant.organizationId

      const activeCategoryId = String(data.categoryId || existing!.categoryId)
      const sourceCat = await prisma.menuCategory.findUnique({
        where: { id: activeCategoryId },
        select: { id: true, name: true, restaurantId: true },
      })

      if (sourceCat && sourceCat.restaurantId !== targetRestaurant.id) {
        const matchedTargetCat = await prisma.menuCategory.findFirst({
          where: {
            restaurantId: targetRestaurant.id,
            name: { equals: sourceCat.name, mode: 'insensitive' },
            deletedAt: null,
          },
          select: { id: true },
        })

        if (matchedTargetCat) {
          data.categoryId = matchedTargetCat.id
        } else {
          const createdTargetCat = await prisma.menuCategory.create({
            data: {
              name: sourceCat.name,
              restaurantId: targetRestaurant.id,
              organizationId: targetRestaurant.organizationId,
            },
            select: { id: true },
          })
          data.categoryId = createdTargetCat.id
        }
      }
    }

    if (body.recipe !== undefined) {
      normalizedRecipe = normalizeRecipeIngredients(body.recipe)
      if (normalizedRecipe.length === 0) {
        return NextResponse.json(
          {
            success: false,
            message: 'At least one raw material / inventory ingredient with a valid quantity is required.',
          },
          { status: 400 }
        )
      }

      stockEval = await evaluateSingleMenuItemStock({
        organizationId: data.organizationId ?? existing!.organizationId,
        dishName: data.name ?? existing!.name,
        currentIsAvailable:
          data.isAvailable !== undefined ? Boolean(data.isAvailable) : existing!.isAvailable,
        metadata: (existing!.metadata as Record<string, any>) || {},
        recipe: normalizedRecipe,
      })

      data.metadata = stockEval.metadata
      data.isAvailable = stockEval.isAvailable
    }

    let updated: any
    try {
      updated = await prisma.menuItem.update({
        where: { id, deletedAt: null },
        data,
        include: { category: { select: { name: true } } },
      })
    } catch (prismaErr: any) {
      if (prismaErr?.code === 'P2025') {
        return NextResponse.json(
          { success: false, message: 'Menu item not found' },
          { status: 404 }
        )
      }
      throw prismaErr
    }

    const formatted = {
      id: updated.id,
      name: updated.name,
      description: updated.description || '',
      categoryId: updated.categoryId,
      restaurantId: updated.restaurantId,
      category: updated.category?.name || 'Uncategorized',
      price: Number(updated.basePrice),
      costPrice: updated.costPrice ? Number(updated.costPrice) : undefined,
      image: updated.imageUrl || '',
      isVeg: updated.isVegetarian,
      isVegan: updated.isVegan,
      isSpicy: updated.isSpicy,
      isAvailable: updated.isAvailable,
      prepTime: updated.preparationTimeMinutes || 15,
      ...(normalizedRecipe ? { recipe: normalizedRecipe } : {}),
      ...(stockEval
        ? {
            missingIngredients: stockEval.missingIngredients,
            maxServings: stockEval.maxServings,
          }
        : {}),
    }

    if (body.isAvailable !== undefined && Object.keys(data).length === 1) {
      updateCachedItemAvailability(id, Boolean(body.isAvailable))
    } else {
      updateCachedMenuItem(formatted)
    }

    return NextResponse.json({
      success: true,
      message: 'Menu item updated successfully',
      data: formatted,
    })
  } catch (error: any) {
    console.error('Error updating menu item:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to update menu item' },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await getRequestActor(request)
    if (actor?.isChef) {
      return NextResponse.json(
        { success: false, message: 'Forbidden: Only Admin can delete menu items' },
        { status: 403 }
      )
    }

    const { id } = await params

    const existing = await prisma.menuItem.findUnique({
      where: { id, deletedAt: null },
    })

    if (!existing) {
      return NextResponse.json(
        { success: false, message: 'Menu item not found' },
        { status: 404 }
      )
    }

    // Soft delete
    await prisma.menuItem.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        isAvailable: false,
        status: 'inactive',
      },
    })

    removeCachedMenuItem(id)
    invalidateAllMenuCaches()

    return NextResponse.json({
      success: true,
      message: 'Menu item deleted successfully',
    })
  } catch (error: any) {
    console.error('Error deleting menu item:', error)
    return NextResponse.json(
      { success: false, message: error?.message || 'Failed to delete menu item' },
      { status: 500 }
    )
  }
}

