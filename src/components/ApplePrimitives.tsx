import React, { useId, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import {
  APPLE_REDUCED_TRANSITION,
  APPLE_SPRING_DISCLOSURE,
  APPLE_SPRING_SNAPPY,
} from '../utils/applePhysics';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  activeThumbClass?: string;
  activeTextClass?: string;
}

interface AppleSegmentedControlProps<T extends string | number> {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedOption<T>[];
  size?: 'xs' | 'sm' | 'md';
  fullWidth?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * Apple HIG Segmented Control with a critically damped spring sliding thumb.
 * Interruptible mid-flight: rapid clicks smoothly redirect the thumb from its live position.
 */
export function AppleSegmentedControl<T extends string | number>({
  value,
  onChange,
  options,
  size = 'sm',
  fullWidth = false,
  ariaLabel,
  className = '',
}: AppleSegmentedControlProps<T>) {
  const layoutGroupId = useId();
  const prefersReduced = useReducedMotion();

  const padCls =
    size === 'xs'
      ? 'px-2.5 py-1 text-[11px]'
      : size === 'md'
        ? 'px-3.5 py-1.5 text-xs'
        : 'px-3 py-1.5 text-xs';

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`inline-flex items-center rounded-[11px] bg-black/[0.055] p-[3px] shadow-[inset_0_0.5px_1px_rgba(0,0,0,0.06)] ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        const thumbClass =
          opt.activeThumbClass ??
          'bg-white shadow-[0_1px_3px_rgba(0,0,0,0.12),0_0.5px_1px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04]';
        const textClass = isActive
          ? (opt.activeTextClass ?? 'text-[#1D1D1F]')
          : 'text-[#6E6E73] hover:text-[#1D1D1F]';

        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={isActive}
            onClick={() => onChange(opt.value)}
            className={`relative z-10 select-none whitespace-nowrap rounded-[8.5px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/50 ${
              fullWidth ? 'flex-1' : ''
            } ${padCls} ${textClass}`}
          >
            {isActive && (
              <motion.span
                layoutId={`seg-thumb-${layoutGroupId}`}
                transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
                className={`pointer-events-none absolute inset-0 -z-10 rounded-[8.5px] ${thumbClass}`}
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface AppleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  accent?: 'blue' | 'orange' | 'green';
  disabled?: boolean;
}

/**
 * Tactile iOS/macOS toggle switch with instant pointer-down thumb feedback
 * and critically damped spring travel.
 */
export const AppleSwitch: React.FC<AppleSwitchProps> = ({
  checked,
  onChange,
  ariaLabel,
  accent = 'blue',
  disabled = false,
}) => {
  const [pressed, setPressed] = useState(false);
  const prefersReduced = useReducedMotion();

  const onTrackColor =
    accent === 'orange'
      ? 'bg-[#D95D08]'
      : accent === 'green'
        ? 'bg-[#28A745]'
        : 'bg-[#0071E3]';

  const thumbWidth = pressed && !prefersReduced ? 22 : 18;
  const thumbOffset = checked ? 38 - 2 - thumbWidth : 2;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onPointerDown={() => !disabled && setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/50 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-45 ${
        checked ? onTrackColor : 'bg-black/[0.14]'
      }`}
    >
      <motion.span
        initial={false}
        animate={{
          x: thumbOffset,
          width: thumbWidth,
        }}
        transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
        className="pointer-events-none block h-[18px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.22),0_0.5px_1px_rgba(0,0,0,0.1)]"
      />
    </button>
  );
};

interface AppleDisclosureProps {
  isOpen: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Interruptible critically-damped spring disclosure container.
 * Clicking mid-transition smoothly reverses from the live height without locking input.
 */
export const AppleDisclosure: React.FC<AppleDisclosureProps> = ({
  isOpen,
  children,
  className = '',
}) => {
  const prefersReduced = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {isOpen && (
        <motion.div
          initial={prefersReduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
          animate={prefersReduced ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
          exit={prefersReduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
          transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_DISCLOSURE}
          className={`overflow-hidden ${className}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
};

interface AppleChevronProps {
  isOpen: boolean;
  className?: string;
}

/**
 * Rotating disclosure chevron with critically damped spring motion.
 */
export const AppleChevron: React.FC<AppleChevronProps> = ({
  isOpen,
  className = 'h-4 w-4 text-[#6E6E73]',
}) => {
  const prefersReduced = useReducedMotion();

  return (
    <motion.span
      aria-hidden="true"
      initial={false}
      animate={{ rotate: isOpen ? 90 : 0 }}
      transition={prefersReduced ? APPLE_REDUCED_TRANSITION : APPLE_SPRING_SNAPPY}
      className="inline-flex shrink-0 items-center justify-center"
    >
      <ChevronRight className={className} />
    </motion.span>
  );
};
