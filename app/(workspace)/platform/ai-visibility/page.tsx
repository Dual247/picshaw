import Link from 'next/link'
import { Database, ShieldCheck, Sparkles } from 'lucide-react'
import { PortalHeader } from '@/components/platform/portal-header'
import { DataForSeoDashboard } from '@/components/platform/dataforseo-dashboard'
export const dynamic = 'force-dynamic'
export const revalidate = 0
export const metadata = { title: 'AI visibility evidence | Picshaw', robots: { index: false, follow: false } }
export default function AiVisibilityPage() {
  const enabled = process.env.PIC_SHAW_DATAFORSEO_ENABLED === 'true'
  return <><PortalHeader /><main id="main-content" className="portal-container portal-command-center"><div className="portal-overview-title"><div><p className="portal-eyebrow">PICSHAW INTELLIGENCE</p><h1>See where AI finds your business</h1><p className="portal-intro">Test a question your customers might ask. See the answer, inspect its sources and identify pages worth improving.</p></div><span className="portal-badge"><ShieldCheck size={14}/>Private workspace</span></div>{enabled ? <DataForSeoDashboard /> : <section className="portal-card portal-ai-empty"><div className="portal-tool-icon"><Sparkles size={25}/></div><span className="portal-badge orange">Not connected</span><h2>AI evidence is not available yet.</h2><p>AI visibility is not connected for this deployment yet. No provider request has been made.</p><div className="portal-ai-empty-detail"><Database size={19}/><p>When enabled, this tool will let you run a buyer-question check or explore saved citation observations. Each result includes its sources and collection date.</p></div><div className="portal-actions"><Link href="/platform/reports" prefetch={false} className="portal-button">Review Google Search</Link><Link href="/platform/analyze" prefetch={false} className="portal-button secondary">Review a page</Link></div></section>}<p className="portal-fine">Buyer-question checks capture individual responses. Database research explores previously collected citations. Each view shows its own scope and dates.</p></main></>
}
