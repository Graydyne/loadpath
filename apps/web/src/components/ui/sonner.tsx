"use client"

import { useUi } from "@/state/ui-store"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { Icon } from "@/components/icon"
import { Spinner } from "@/components/ui/spinner"

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useUi((s) => s.theme)

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        success: <Icon name="circle-check" size="md" />,
        info: <Icon name="info" size="md" />,
        warning: <Icon name="triangle-alert" size="md" />,
        error: <Icon name="octagon-x" size="md" />,
        loading: <Spinner />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        // The text takes the toast's full width; a toast's one action (lib/toast.ts) wraps onto
        // its own line at the end, instead of squeezing the text into a column beside it.
        classNames: {
          toast: "cn-toast flex-wrap",
          content: "min-w-0 flex-1 basis-[calc(100%-2rem)]",
          actionButton: "ms-auto",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
