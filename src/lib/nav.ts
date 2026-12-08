import { Activity, Bell, Cloud, Gauge, LayoutDashboard, RefreshCw, Settings, Unplug, Users } from "lucide-react";

export const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard, planned: false },
  { href: "/accounts", label: "SSH Accounts", icon: Users, planned: false },
  { href: "/sessions", label: "Connections", icon: Unplug, planned: false },
  { href: "/sync", label: "Server Sync", icon: RefreshCw, planned: false },
  { href: "/bandwidth", label: "Bandwidth", icon: Gauge, planned: true },
  { href: "/notifications", label: "Notifications", icon: Bell, planned: true },
  { href: "/monitoring", label: "Server Monitoring", icon: Activity, planned: true },
  { href: "/cloudfront", label: "CloudFront", icon: Cloud, planned: true },
  { href: "/settings", label: "Settings", icon: Settings, planned: false },
] as const;
