import RequirePermission from "@/app/require-permission";

// Solo quienes pueden crear y editar.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <RequirePermission need="manage">{children}</RequirePermission>;
}
