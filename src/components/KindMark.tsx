import {
  AlertCircle,
  CheckCircle2,
  FileText,
  HelpCircle,
  Lightbulb,
  Repeat,
} from 'lucide-react';
import { KIND_COLOR_MAP, KIND_LABEL_MAP, type SignalKind } from '../../shared/schema';

export function KindIcon({
  kind,
  className = 'h-3.5 w-3.5',
}: {
  kind: SignalKind;
  className?: string;
}) {
  const color = KIND_COLOR_MAP[kind];
  switch (kind) {
    case 'action':
      return <CheckCircle2 className={className} style={{ color }} />;
    case 'routine':
      return <Repeat className={className} style={{ color }} />;
    case 'idea':
      return <Lightbulb className={className} style={{ color }} />;
    case 'question':
      return <HelpCircle className={className} style={{ color }} />;
    case 'blocker':
      return <AlertCircle className={className} style={{ color }} />;
    default:
      return <FileText className={className} style={{ color }} />;
  }
}

export function KindDotLabel({
  kind,
  showIcon = false,
  className = '',
}: {
  kind: SignalKind;
  showIcon?: boolean;
  className?: string;
}) {
  const color = KIND_COLOR_MAP[kind];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12px] text-[#9D9A91] ${className}`}>
      <span
        className="h-1.5 w-1.5 rounded-full shrink-0"
        style={{ backgroundColor: color }}
        aria-hidden="true"
      />
      {showIcon && <KindIcon kind={kind} className="h-3 w-3 shrink-0" />}
      <span>{KIND_LABEL_MAP[kind]}</span>
    </span>
  );
}
