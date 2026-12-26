export interface Certification {
  name: string;
  title: string;
  detail: string;
  benefit: string;
  image: string;
  alt: string;
}

/** Held by Teamsource, the company, rather than by the product. */
export const certifications: Certification[] = [
  {
    name: "NITDA",
    title: "Accredited by NITDA",
    detail: "Teamsource is a System Integrator accredited by the National Information Technology Development Agency.",
    benefit: "The company connecting your systems is accredited to do it.",
    image: "/images/companies/NITDA%20LOGO.svg",
    alt: "NITDA logo",
  },
  {
    name: "ISO 27001",
    title: "ISO 27001 certified",
    detail: "Teamsource is certified to the international standard for managing information security.",
    benefit: "Your records are with a company that has a formal system for keeping information safe.",
    image: "/images/companies/ISO%20CERTIFICATE.svg",
    alt: "ISO 27001 certified badge",
  },
  {
    name: "NDPC",
    title: "NDPC compliant",
    detail: "Teamsource is compliant with the data protection rules set by the Nigeria Data Protection Commission.",
    benefit: "Your customers' and staff's personal details are handled with the care Nigerian law asks for.",
    image: "/images/companies/NDPC%20LOGO.svg",
    alt: "Nigeria Data Protection Commission logo",
  },
];
