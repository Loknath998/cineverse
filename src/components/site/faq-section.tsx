import * as React from "react";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { ChevronDown } from "lucide-react";
import { cn } from "../../lib/utils";

export interface FaqItem {
  question: string;
  answer: React.ReactNode;
}

export interface FaqSectionProps {
  items: FaqItem[];
  title?: string;
  subtitle?: string;
  eyebrow?: string;
  className?: string;
  id?: string;
}

export function FaqSection({
  items,
  title = "Frequently Asked Questions",
  subtitle = "Everything you need to know about CineVerse and your library.",
  eyebrow = "FAQ",
  className,
  id = "faq-section",
}: FaqSectionProps) {
  if (!items || items.length === 0) return null;

  return (
    <section id={id} className={cn("mx-auto max-w-[1400px] px-4 py-16 sm:px-8", className)}>
      <div className="mb-8 max-w-2xl">
        {eyebrow ? <div className="label-gold">{eyebrow}</div> : null}
        <h2 className="section-title mt-2 font-display text-2xl sm:text-3xl font-bold text-foreground tracking-tight">
          {title}
        </h2>
        {subtitle ? (
          <p className="mt-2 font-sans text-xs text-muted-foreground leading-relaxed">
            {subtitle}
          </p>
        ) : null}
      </div>

      <AccordionPrimitive.Root type="multiple" className="space-y-3">
        {items.map((item, index) => (
          <AccordionPrimitive.Item
            key={index}
            value={`faq-${index}`}
            className="group rounded-2xl border border-border/60 bg-surface/50 backdrop-blur-sm transition-all duration-300 data-[state=open]:border-gold/40 data-[state=open]:bg-surface/80 data-[state=open]:shadow-lg data-[state=open]:shadow-gold/5 overflow-hidden"
          >
            <AccordionPrimitive.Header className="flex">
              <AccordionPrimitive.Trigger className="flex flex-1 items-center justify-between gap-4 p-5 text-left font-display text-sm sm:text-base font-semibold text-foreground transition-all hover:text-gold cursor-pointer [&[data-state=open]>svg]:rotate-180">
                <span>{item.question}</span>
                <ChevronDown className="size-4 shrink-0 text-gold transition-transform duration-300 ease-out" />
              </AccordionPrimitive.Trigger>
            </AccordionPrimitive.Header>
            <AccordionPrimitive.Content className="overflow-hidden font-sans text-xs sm:text-sm leading-relaxed text-muted-foreground data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down">
              <div className="px-5 pb-5 pt-2 text-muted-foreground/90 border-t border-border/20">
                {typeof item.answer === "string" ? <p>{item.answer}</p> : item.answer}
              </div>
            </AccordionPrimitive.Content>
          </AccordionPrimitive.Item>
        ))}
      </AccordionPrimitive.Root>
    </section>
  );
}
