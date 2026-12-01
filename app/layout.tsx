import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { TooltipProvider } from '@/components/ui/tooltip'
import './globals.css'

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] })
const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
})

export const metadata: Metadata = {
  title: 'RestaurantOS — Enterprise Restaurant Management',
  description: 'World-class restaurant operating system for modern hospitality.',
  generator: 'v0.app',
}

export const viewport: Viewport = {
  colorScheme: 'dark light',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f7f8' },
    { media: '(prefers-color-scheme: dark)', color: '#111318' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} bg-background`}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var p=new URLSearchParams(window.location.search);var ut=p.get('theme');var t=ut||localStorage.getItem('theme');if(ut){try{localStorage.setItem('theme',ut);}catch(e){}}if(t==='dark'){document.documentElement.classList.add('dark');document.documentElement.classList.remove('light');}else if(t==='light'){document.documentElement.classList.remove('dark');document.documentElement.classList.add('light');}else{var prefersDark=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;if(prefersDark){document.documentElement.classList.add('dark');document.documentElement.classList.remove('light');}else{document.documentElement.classList.remove('dark');document.documentElement.classList.add('light');}}}catch(e){}})();(function(){try{if(window.__rmsFetchPatched)return;window.__rmsFetchPatched=true;var origFetch=window.fetch.bind(window);var authPaths=['/api/auth/login','/api/customer/auth/login','/api/customer/auth/register','/api/customer/auth/guest-login'];window.fetch=function(input,init){try{var url=typeof input==='string'?input:(input instanceof URL?input.href:(input&&input.url)||'');var path=url.indexOf('/api/')===0?url:(url.indexOf(window.location.origin+'/api/')===0?url.slice(window.location.origin.length):null);if(path&&!authPaths.some(function(ap){return path.indexOf(ap)===0;})){var tok=sessionStorage.getItem('rms_window_token');var typ=sessionStorage.getItem('rms_window_session_type');if(tok){var hdrs=new Headers((init&&init.headers)||(input instanceof Request?input.headers:undefined));if(!hdrs.has('x-rms-session'))hdrs.set('x-rms-session',tok);if(typ&&!hdrs.has('x-rms-session-type'))hdrs.set('x-rms-session-type',typ);return origFetch(input,Object.assign({},init,{headers:hdrs}));}}}catch(e){}return origFetch(input,init);};}catch(e){}})();`,
          }}
        />
      </head>
      <body className="font-sans antialiased">
        <TooltipProvider delay={300}>
          {children}
        </TooltipProvider>
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
