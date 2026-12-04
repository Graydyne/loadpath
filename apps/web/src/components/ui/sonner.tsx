"use client"

import { useUi } from "@/state/ui-store"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { Icon } from "@/components/icon"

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
        loading: <Icon name="loader-circle" size="md" className="animate-spin" />,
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
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
