import '@fontsource-variable/geologica';
import { Compliance } from '@/components/landing/Compliance';
import { Hero360 } from '@/components/landing/Hero360';
import { ClosingCall, HomeFooter, HomeHeader, Modules, Questions, TrustedBy } from '@/components/landing/HomeSections';
import { InsightsSection } from '@/components/landing/InsightsSection';
import { ProductTour } from '@/components/landing/ProductTour';
import { TryInvoice } from '@/components/landing/TryInvoice';
import '@/components/landing/home.css';
import '@/components/landing/home360.css';

export default function LandingPage() {
  return (
    <div className="t360">
      <a className="t-skip" href="#products">Skip to content</a>
      <HomeHeader />
      <main>
        <Hero360 />
        <TrustedBy />
        <ProductTour />
        <TryInvoice />
        <Modules />
        <Compliance />
        <div className="ts-home t-insights"><InsightsSection /></div>
        <Questions />
        <ClosingCall />
      </main>
      <HomeFooter />
    </div>
  );
}
