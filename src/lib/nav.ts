import { Activity, Bell, Cloud, Gauge, LayoutDashboard, Settings, Users } from "lucide-react";

export const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard, planned: false },
  { href: "/accounts", label: "SSH Accounts", icon: Users, planned: false },
  { href: "/bandwidth", label: "Bandwidth", icon: Gauge, planned: true },
  { href: "/notifications", label: "Notifications", icon: Bell, planned: true },
  { href: "/monitoring", label: "Server Monitoring", icon: Activity, planned: true },
  { href: "/cloudfront", label: "CloudFront", icon: Cloud, planned: true },
  { href: "/settings", label: "Settings", icon: Settings, planned: false },
] as const;
