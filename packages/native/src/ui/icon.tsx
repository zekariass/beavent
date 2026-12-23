import { iconStroke, size as sizes, type ColorToken } from "@beavent/ui";
import type { LucideIcon } from "lucide-react-native";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import ArrowRight from "lucide-react-native/icons/arrow-right";
import BadgeCheck from "lucide-react-native/icons/badge-check";
import Bell from "lucide-react-native/icons/bell";
import Bookmark from "lucide-react-native/icons/bookmark";
import Calendar from "lucide-react-native/icons/calendar";
import CalendarDays from "lucide-react-native/icons/calendar-days";
import Camera from "lucide-react-native/icons/camera";
import ChartColumn from "lucide-react-native/icons/chart-column";
import Check from "lucide-react-native/icons/check";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import ChevronUp from "lucide-react-native/icons/chevron-up";
import CircleCheck from "lucide-react-native/icons/circle-check";
import CircleX from "lucide-react-native/icons/circle-x";
import Clock from "lucide-react-native/icons/clock";
import Compass from "lucide-react-native/icons/compass";
import Copy from "lucide-react-native/icons/copy";
import CreditCard from "lucide-react-native/icons/credit-card";
import Download from "lucide-react-native/icons/download";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import Eye from "lucide-react-native/icons/eye";
import Gift from "lucide-react-native/icons/gift";
import Globe from "lucide-react-native/icons/globe";
import Heart from "lucide-react-native/icons/heart";
import House from "lucide-react-native/icons/house";
import Image from "lucide-react-native/icons/image";
import Info from "lucide-react-native/icons/info";
import LayoutGrid from "lucide-react-native/icons/layout-grid";
import List from "lucide-react-native/icons/list";
import Lock from "lucide-react-native/icons/lock";
import LogOut from "lucide-react-native/icons/log-out";
import Mail from "lucide-react-native/icons/mail";
import Map from "lucide-react-native/icons/map";
import MapPin from "lucide-react-native/icons/map-pin";
import MessageCircle from "lucide-react-native/icons/message-circle";
import Minus from "lucide-react-native/icons/minus";
import Moon from "lucide-react-native/icons/moon";
import Navigation from "lucide-react-native/icons/navigation";
import Pencil from "lucide-react-native/icons/pencil";
import Phone from "lucide-react-native/icons/phone";
import Plus from "lucide-react-native/icons/plus";
import QrCode from "lucide-react-native/icons/qr-code";
import ReceiptText from "lucide-react-native/icons/receipt-text";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Scan from "lucide-react-native/icons/scan";
import Scissors from "lucide-react-native/icons/scissors";
import Search from "lucide-react-native/icons/search";
import Settings from "lucide-react-native/icons/settings";
import Share from "lucide-react-native/icons/share";
import ShieldCheck from "lucide-react-native/icons/shield-check";
import SlidersHorizontal from "lucide-react-native/icons/sliders-horizontal";
import Smartphone from "lucide-react-native/icons/smartphone";
import Sparkles from "lucide-react-native/icons/sparkles";
import Star from "lucide-react-native/icons/star";
import Store from "lucide-react-native/icons/store";
import Sun from "lucide-react-native/icons/sun";
import Tag from "lucide-react-native/icons/tag";
import Ticket from "lucide-react-native/icons/ticket";
import Timer from "lucide-react-native/icons/timer";
import Trash2 from "lucide-react-native/icons/trash-2";
import TriangleAlert from "lucide-react-native/icons/triangle-alert";
import Upload from "lucide-react-native/icons/upload";
import User from "lucide-react-native/icons/user";
import Users from "lucide-react-native/icons/users";
import Wallet from "lucide-react-native/icons/wallet";
import WifiOff from "lucide-react-native/icons/wifi-off";
import X from "lucide-react-native/icons/x";

import { useApp } from "../app-context";

/**
 * The icon set (Figma "Icons", DESIGN_TOKENS.md §7.2): Lucide, 1.75 stroke, one set on every platform. Icons are imported
 * one by one (`lucide-react-native/icons/<name>`) so only the ones listed here reach the bundle; add new ones here.
 * Names are semantic (`success`, `error`, `pin`), not Lucide's.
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
};

/** Icons drawn filled in the active colour (a saved heart, a rating star). */
const FILLED = new Set<IconName>(["heartFilled", "starFilled"]);

export type IconName =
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

/** Decorative by default (hidden from screen readers); the parent control carries the label. */
export function Icon({
  name,
  size = "md",
  tone = "text",
}: {
  name: IconName;
  size?: keyof typeof sizes.icon;
  tone?: ColorToken;
}) {
  const { colors } = useApp();
  const Glyph = ICONS[name] as LucideIcon;
  const tint = colors[tone];
  return (
    <Glyph
      size={sizes.icon[size]}
      color={tint}
      fill={FILLED.has(name) ? tint : "none"}
      strokeWidth={iconStroke}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
