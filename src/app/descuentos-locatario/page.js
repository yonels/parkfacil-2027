import AppShell from "@/components/layout/AppShell";
import PageHeader from "@/components/ui/PageHeader";
import StoreDiscountsManager from "@/components/storeDiscounts/StoreDiscountsManager";

export const metadata = { title: "Descuentos por locatario | ParkFacil" };

export default function DescuentosLocatarioPage() {
  return (
    <AppShell title="Descuentos por locatario" description="Módulo Off Street">
      <div className="space-y-6">
        <PageHeader title="Descuentos por locatario" description="Define el % de descuento de cada tienda, restaurante o servicio de tus estacionamientos." />
        <StoreDiscountsManager />
      </div>
    </AppShell>
  );
}
