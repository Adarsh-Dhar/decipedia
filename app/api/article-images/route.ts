import { put } from '@vercel/blob'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { ApiClientError, apiRequest } from '@/lib/api-client'
import { walletApiAuth } from '@/lib/api-auth'
import { rateLimit } from '@/lib/auth/rate-limit'

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const maxImageSize = 5 * 1024 * 1024
const meSchema = z.object({ user: z.object({ id: z.string() }).passthrough() })

function matchesImageSignature(type: string, bytes: Uint8Array) {
  if (type === 'image/png') return bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
  if (type === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
  if (type === 'image/gif') return new TextDecoder().decode(bytes.subarray(0, 6)).match(/^GIF8[79]a$/) !== null
  if (type === 'image/webp') return new TextDecoder().decode(bytes.subarray(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.subarray(8, 12)) === 'WEBP'
  return false
}

export async function POST(request: NextRequest) {
  try {
    const auth = walletApiAuth(request)
    let wallet: string
    try {
      const me = await apiRequest({ path: 'me', schema: meSchema, auth })
      wallet = me.user.id
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        return NextResponse.json({ error: 'Sign in with your wallet to upload article images.' }, { status: 401 })
      }
      throw error
    }

    const blobToken = process.env.BLOB_READ_WRITE_TOKEN
    if (!blobToken) return NextResponse.json({ error: 'Image uploads are not configured.' }, { status: 503 })
    if (!rateLimit(`upload:${wallet}`, { windowMs: 60 * 60_000, max: 30 })) {
      return NextResponse.json({ error: 'Upload limit reached. Try again later.' }, { status: 429 })
    }

    const formData = await request.formData()
    const file = formData.get('file')

    if (!(file instanceof File)) return NextResponse.json({ error: 'Choose an image file to upload.' }, { status: 400 })
    if (!imageTypes.has(file.type)) return NextResponse.json({ error: 'Use a PNG, JPEG, WebP, or GIF image.' }, { status: 415 })
    if (file.size === 0 || file.size > maxImageSize) return NextResponse.json({ error: 'Images must be smaller than 5 MB.' }, { status: 413 })

    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    if (!matchesImageSignature(file.type, bytes)) return NextResponse.json({ error: 'The file content does not match a supported image format.' }, { status: 415 })

    const extension = file.type.split('/')[1].replace('jpeg', 'jpg')
    const walletSegment = wallet.replace(/^0x/i, '').toLowerCase().slice(0, 16)
    const blob = await put(`article-images/${walletSegment}/${crypto.randomUUID()}.${extension}`, file, {
      access: 'public',
      addRandomSuffix: false,
      contentType: file.type,
      token: blobToken,
    })

    return NextResponse.json({ url: blob.url }, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Image upload failed. Please try again.' }, { status: 500 })
  }
}
