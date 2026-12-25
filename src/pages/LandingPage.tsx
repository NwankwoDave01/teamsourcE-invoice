import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Menu, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '@/components/shared/BrandMark';
import { Faq, FinalCta, SiteFooter } from '@/components/landing/LandingSections';
import { TrustedCompaniesMarquee } from '@/components/landing/TrustedCompaniesMarquee';
import { CertificationStrip } from '@/components/landing/CertificationStrip';
import { CustomerStories } from '@/components/landing/CustomerStories';
import { InsightsSection } from '@/components/landing/InsightsSection';
import { WorkflowOverview, CategoryNav } from '@/components/landing/TrustNavigation';
import { ProductShowcases } from '@/components/landing/ProductShowcases';
import { FlowHero } from '@/components/landing/FlowHero';
import { Reveal } from '@/components/landing/Reveal';
import { PlatformBento } from '@/components/landing/PlatformBento';
import '@fontsource-variable/schibsted-grotesk';
import '@/components/landing/home.css';
import '@/components/landing/flow.css';

const navigation = [['Platform','#platform'],['Products','#products'],['Compliance','#security'],['Use cases','#stories'],['Insights','#insights'],['Resources','#resources']];
const categories = [['E-Invoicing','e-invoicing'],['Banking','banking'],['Accounting','accounting'],['Human Resources','human-resources'],['Inventory','inventory'],['Sales','sales'],['Security & Compliance','security']] as const;
function AccountLinks() { return <div className="account-links"><Link to="/auth/login">Sign in</Link><Link className="home-btn" to="/auth/signup">Get started <ArrowRight size={15}/></Link></div>; }
function Navigation() {
  const [open,setOpen]=useState(false); const [scrolled,setScrolled]=useState(false); const menu=useRef<HTMLDetailsElement>(null); const toggle=useRef<HTMLButtonElement>(null);
  useEffect(()=>{const close=(e:PointerEvent)=>{if(!menu.current?.contains(e.target as Node)&&menu.current)menu.current.open=false};document.addEventListener('pointerdown',close);return ()=>document.removeEventListener('pointerdown',close)},[]);
  useEffect(()=>{const update=()=>setScrolled(window.scrollY>12);update();window.addEventListener('scroll',update,{passive:true});return()=>window.removeEventListener('scroll',update)},[]);
  return <header className={'home-header'+(scrolled?' scrolled':'')} onKeyDown={e=>{if(e.key==='Escape'){if(open){setOpen(false);toggle.current?.focus()}if(menu.current?.open){menu.current.open=false;menu.current.querySelector('summary')?.focus()}}}}><div className="shell nav-inner"><Link to="/" aria-label="TS-Flow home"><BrandMark variant="auth" size="md" subtitle="by Teamsource"/></Link><nav aria-label="Main navigation" className="desktop-nav">{navigation.map(([name,href])=>name==='Products'?<details ref={menu} key={name}><summary>{name}<ChevronDown size={13}/></summary><div>{categories.map(([label,id])=><a key={id} href={'#'+id} onClick={()=>{if(menu.current)menu.current.open=false}}>{label}</a>)}</div></details>:<a key={name} href={href}>{name}</a>)}</nav><AccountLinks/><button ref={toggle} className="menu-toggle" aria-label={open?'Close menu':'Open menu'} aria-expanded={open} aria-controls="mobile-nav" onClick={()=>setOpen(!open)}>{open?<X/>:<Menu/>}</button></div>{open&&<nav id="mobile-nav" aria-label="Mobile navigation" onClick={()=>setOpen(false)}>{navigation.map(([name,href])=><a key={name} href={href}>{name}</a>)}<div className="mobile-product-links" aria-label="Product modules">{categories.map(([label,id])=><a key={id} href={'#'+id}>{label}</a>)}</div><AccountLinks/></nav>}</header>
}
export default function LandingPage(){return <div className="ts-home font-sans"><a className="sr-only focus:not-sr-only" href="#platform">Skip to content</a><Navigation/><main>
  <FlowHero/>
  <PlatformBento/><Reveal><TrustedCompaniesMarquee/></Reveal><Reveal><CertificationStrip/></Reveal><CategoryNav categories={categories}/><ProductShowcases/><Reveal><WorkflowOverview/></Reveal><Reveal><CustomerStories/></Reveal><Reveal><InsightsSection/></Reveal><Reveal><Faq/></Reveal><Reveal><FinalCta/></Reveal></main><SiteFooter/></div>}
