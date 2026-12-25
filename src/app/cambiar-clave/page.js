import ChangePasswordForm from "@/components/auth/ChangePasswordForm";

export const metadata = { title: "Definir clave personal | ParkFacil" };

export default function CambiarClavePage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-5 py-10">
      <section
        className="w-full max-w-md rounded-3xl border border-[var(--pf-color-brand-border)] p-7 text-white shadow-2xl sm:p-10"
        style={{ backgroundImage: "linear-gradient(to bottom right, var(--pf-color-brand-500), var(--pf-color-brand-600), var(--pf-color-brand-700))" }}
      >
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-white/80">Primer ingreso</p>
        <h1 className="mt-3 text-3xl font-bold text-white">Define tu clave personal</h1>
        <p className="mt-3 text-sm leading-6 text-white/85">Ingresaste con una clave temporal. Para continuar, crea una clave que solo tú conozcas.</p>
        <ChangePasswordForm />
      </section>
    </main>
  );
}
