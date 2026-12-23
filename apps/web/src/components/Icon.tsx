import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Bell,
  Bookmark,
  Calendar,
  CalendarDays,
  Camera,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  CircleX,
  Clock,
  Compass,
  Copy,
  CreditCard,
  Download,
  Ellipsis,
  Eye,
  Gift,
  Globe,
  Heart,
  House,
  Image,
  Info,
  LayoutGrid,
  List,
  Lock,
  LogOut,
  Mail,
  Map,
  MapPin,
  MessageCircle,
  Minus,
  Moon,
  Navigation,
  Pencil,
  Phone,
  Plus,
  QrCode,
  ReceiptText,
  RefreshCw,
  Scan,
  Scissors,
  Search,
  Settings,
  Share,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Star,
  Store,
  Sun,
  Tag,
  Ticket,
  Timer,
  Trash2,
  TriangleAlert,
  Upload,
  User,
  Users,
  Wallet,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";
import { iconStroke } from "@beavent/ui";

/**
 * The web icon set (Figma "Icons"): Lucide, 1.75 stroke, with the same semantic names as the `Icon` of `@beavent/native`
 * (`success`, `error`, `pin` …). Decorative by default (`aria-hidden`); give an icon-only control its translated
 * `aria-label` on the control. Colour follows `currentColor`: set it with `text-*` token classes.
 */
const ICONS: Record<string, LucideIcon> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  error: TriangleAlert,
  chevron: ChevronRight,
  check: Check,
  search: Search,
  close: X,
  heart: Heart,
  heartFilled: Heart,
  back: ArrowLeft,
  forward: ArrowRight,
  chevronDown: ChevronDown,
  chevronBack: ChevronLeft,
  chevronUp: ChevronUp,
  bell: Bell,
  bookmark: Bookmark,
  calendar: Calendar,
  calendarDays: CalendarDays,
  camera: Camera,
  chart: ChartColumn,
  cancel: CircleX,
  clock: Clock,
  compass: Compass,
  copy: Copy,
  card: CreditCard,
  download: Download,
  more: Ellipsis,
  eye: Eye,
  gift: Gift,
  globe: Globe,
  home: House,
  image: Image,
  grid: LayoutGrid,
  list: List,
  lock: Lock,
  signOut: LogOut,
  mail: Mail,
  map: Map,
  pin: MapPin,
  message: MessageCircle,
  minus: Minus,
  moon: Moon,
  navigate: Navigation,
  edit: Pencil,
  phone: Phone,
  plus: Plus,
  qr: QrCode,
  receipt: ReceiptText,
  refresh: RefreshCw,
  scan: Scan,
  scissors: Scissors,
  settings: Settings,
  share: Share,
  shield: ShieldCheck,
  filters: SlidersHorizontal,
  device: Smartphone,
  sparkles: Sparkles,
  star: Star,
  starFilled: Star,
  store: Store,
  sun: Sun,
  tag: Tag,
  ticket: Ticket,
  timer: Timer,
  trash: Trash2,
  upload: Upload,
  user: User,
  users: Users,
  wallet: Wallet,
  wifiOff: WifiOff,
  verified: BadgeCheck,
  // Names used by the public site before the shared set existed.
  mapPin: MapPin,
  circleCheck: CircleCheck,
  chevronRight: ChevronRight,
  chevronLeft: ChevronLeft,
  x: X,
  sliders: SlidersHorizontal,
};

export type IconName =
  | "mapPin"
  | "circleCheck"
  | "chevronRight"
  | "chevronLeft"
  | "x"
  | "sliders"
  | "info"
  | "success"
  | "warning"
  | "error"
  | "chevron"
  | "check"
  | "search"
  | "close"
  | "heart"
  | "heartFilled"
  | "back"
  | "forward"
  | "chevronDown"
  | "chevronBack"
  | "chevronUp"
  | "bell"
  | "bookmark"
  | "calendar"
  | "calendarDays"
  | "camera"
  | "chart"
  | "cancel"
  | "clock"
  | "compass"
  | "copy"
  | "card"
  | "download"
  | "more"
  | "eye"
  | "gift"
  | "globe"
  | "home"
  | "image"
  | "grid"
  | "list"
  | "lock"
  | "signOut"
  | "mail"
  | "map"
  | "pin"
  | "message"
  | "minus"
  | "moon"
  | "navigate"
  | "edit"
  | "phone"
  | "plus"
  | "qr"
  | "receipt"
  | "refresh"
  | "scan"
  | "scissors"
  | "settings"
  | "share"
  | "shield"
  | "filters"
  | "device"
  | "sparkles"
  | "star"
  | "starFilled"
  | "store"
  | "sun"
  | "tag"
  | "ticket"
  | "timer"
  | "trash"
  | "upload"
  | "user"
  | "users"
  | "wallet"
  | "wifiOff"
  | "verified";

const FILLED = new Set<IconName>(["heartFilled", "starFilled"]);
const SIZE = { sm: 16, md: 20, lg: 24 } as const;

export function Icon({
  name,
  size = "md",
  className,
}: {
  name: IconName;
  /** A named size, or pixels. */
  size?: keyof typeof SIZE | number;
  className?: string;
}) {
  const Glyph = ICONS[name] as LucideIcon;
  return (
    <Glyph
      size={typeof size === "number" ? size : SIZE[size]}
      strokeWidth={iconStroke}
      fill={FILLED.has(name) ? "currentColor" : "none"}
      aria-hidden="true"
      className={className}
    />
  );
}
