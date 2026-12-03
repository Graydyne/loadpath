import { useNavigate } from "@tanstack/react-router"
import { ReportPage } from "./ReportPage"

/** The /report route, loaded on demand so the workspace bundle never carries it. */
export function ReportRoute() {
  const navigate = useNavigate()
  return <ReportPage onBack={() => void navigate({ to: "/", search: (s) => s })} />
}
