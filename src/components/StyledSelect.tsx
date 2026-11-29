'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import styles from './StyledSelect.module.css';

export type StyledSelectOption = { value: string; label: string };

type StyledSelectProps = {
  value: string | number;
  options: StyledSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
};

export default function StyledSelect({ value, options, onChange, ariaLabel, className = '' }: StyledSelectProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();
  const selectedValue = String(value);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === selectedValue));
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(selectedIndex);

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listboxId}-option-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open, activeIndex, listboxId]);

  const selectIndex = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setActiveIndex(selectedIndex);
        setOpen(true);
      } else {
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex((index) => (index + direction + options.length) % options.length);
      }
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex(event.key === 'Home' ? 0 : Math.max(0, options.length - 1));
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (open) selectIndex(activeIndex);
      else {
        setActiveIndex(selectedIndex);
        setOpen(true);
      }
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={`${styles.root} ${className}`} data-open={open}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-activedescendant={open ? `${listboxId}-option-${activeIndex}` : undefined}
        onClick={() => {
          setActiveIndex(selectedIndex);
          setOpen((wasOpen) => !wasOpen);
        }}
        onKeyDown={onKeyDown}
      >
        <span className={styles.value}>{options[selectedIndex]?.label ?? selectedValue}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && <div id={listboxId} className={styles.listbox} role="listbox" aria-label={ariaLabel}>
        {options.map((option, index) => (
          <div
            id={`${listboxId}-option-${index}`}
            key={option.value}
            className={`${styles.option} ${index === activeIndex ? styles.optionActive : ''} ${option.value === selectedValue ? styles.optionSelected : ''}`}
            role="option"
            aria-selected={option.value === selectedValue}
            onMouseEnter={() => setActiveIndex(index)}
            onClick={() => selectIndex(index)}
          >
            <span>{option.label}</span>
            {option.value === selectedValue && <Check size={13} aria-hidden="true" />}
          </div>
        ))}
      </div>}
    </div>
  );
}
