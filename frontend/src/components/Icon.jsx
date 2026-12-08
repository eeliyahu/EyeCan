import {
  ArrowRight, BedDouble, Check, Delete, Eye, EyeOff, GlassWater, Info, Keyboard, Maximize, MessagesSquare,
  Minimize, Minus, Moon, Mouse, Phone, Plus, ScanEye, Send, Settings, Siren, Space, Sun,
  Toilet, UtensilsCrossed, Volume2, VolumeX, X,
} from 'lucide-react';

const icons = {
  food: UtensilsCrossed,
  water: GlassWater,
  bed: BedDouble,
  toilet: Toilet,
  talk: MessagesSquare,
  siren: Siren,
  settings: Settings,
  sun: Sun,
  moon: Moon,
  eye: Eye,
  eyeOff: EyeOff,
  sound: Volume2,
  mute: VolumeX,
  back: ArrowRight,
  backspace: Delete,
  space: Space,
  plus: Plus,
  minus: Minus,
  send: Send,
  check: Check,
  close: X,
  calibrate: ScanEye,
  keyboard: Keyboard,
  mouse: Mouse,
  phone: Phone,
  info: Info,
  maximize: Maximize,
  minimize: Minimize,
};

export function Icon({ name, className = 'icon' }) {
  const Glyph = icons[name];
  return Glyph ? <Glyph className={className} aria-hidden="true" strokeWidth={2.2} /> : null;
}
