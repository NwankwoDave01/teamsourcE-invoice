import {
  Boxes, Briefcase, Building2, CalendarDays, Car, ClipboardList, FileText, Folder, GraduationCap, Handshake, HeartPulse, House, Laptop,
  LifeBuoy, MapPin, Megaphone, Package, Plane, Receipt, ShieldCheck, ShoppingCart, Star, Truck, Users, Wrench, type LucideIcon,
} from "lucide-react";

/** Icons a module can use. The database stores only the name. */
export const MODULE_ICONS: Record<string, { label: string; icon: LucideIcon }> = {
  package: { label: "Box", icon: Package },
  briefcase: { label: "Briefcase", icon: Briefcase },
  folder: { label: "Folder", icon: Folder },
  "clipboard-list": { label: "Checklist", icon: ClipboardList },
  "file-text": { label: "Document", icon: FileText },
  receipt: { label: "Receipt", icon: Receipt },
  handshake: { label: "Handshake", icon: Handshake },
  users: { label: "People", icon: Users },
  building: { label: "Building", icon: Building2 },
  house: { label: "House", icon: House },
  "map-pin": { label: "Location", icon: MapPin },
  truck: { label: "Truck", icon: Truck },
  car: { label: "Car", icon: Car },
  plane: { label: "Plane", icon: Plane },
  wrench: { label: "Tools", icon: Wrench },
  laptop: { label: "Laptop", icon: Laptop },
  boxes: { label: "Stock", icon: Boxes },
  "shopping-cart": { label: "Cart", icon: ShoppingCart },
  "calendar-days": { label: "Calendar", icon: CalendarDays },
  "life-buoy": { label: "Support", icon: LifeBuoy },
  "shield-check": { label: "Shield", icon: ShieldCheck },
  "graduation-cap": { label: "Training", icon: GraduationCap },
  "heart-pulse": { label: "Health", icon: HeartPulse },
  megaphone: { label: "Campaign", icon: Megaphone },
  star: { label: "Star", icon: Star },
};

export const moduleIcon = (name: string | null | undefined): LucideIcon => MODULE_ICONS[name ?? ""]?.icon ?? Package;
