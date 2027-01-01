import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  serverExternalPackages: ['pg', 'typeorm'],
  outputFileTracingIncludes: {
    '/api/pdf/export': [
      './node_modules/@expo-google-fonts/noto-sans/400Regular/*.ttf',
      './node_modules/@expo-google-fonts/noto-sans/700Bold/*.ttf',
      './node_modules/@expo-google-fonts/noto-sans/400Regular_Italic/*.ttf',
      './node_modules/@expo-google-fonts/noto-sans/700Bold_Italic/*.ttf'
    ]
  },
  turbopack: {
    root: process.cwd()
  }
}

export default nextConfig
