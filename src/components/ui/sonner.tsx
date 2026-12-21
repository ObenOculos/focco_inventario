import { useEffect } from 'react';
import { Toaster as Sonner, toast } from 'sonner';

type ToasterProps = React.ComponentProps<typeof Sonner>;

/**
 * Toasts do sistema.
 *
 * A configuração anterior era de outro projeto visual: `borderRadius: '0'` (canto vivo num
 * app inteiramente arredondado), bordas de 2px, e sombras duras deslocadas
 * (`shadow-[4px_4px_0_0_...]`) de estilo neobrutalista. As cores de estado eram `hsl()`
 * cravados no arquivo — um quinto verde e um terceiro âmbar, fora de qualquer token.
 *
 * Agora segue o mesmo contrato das demais superfícies: raio 16px, borda de 1px, elevação de
 * camada flutuante (`shadow-lg`) e os tokens `*-subtle`/`*-strong` dos estados. Ver
 * DESIGN_SYSTEM.md, seções 2 e 6.
 *
 * Fechar (Erick, 21/12/2026): o X fica no canto superior direito, DENTRO do toast e na cor do
 * texto — o padrão do Sonner o pendura no canto esquerdo, como um botão branco à parte. E
 * clicar em qualquer ponto do toast fecha: o Sonner não tem essa opção, então o clique é
 * repassado ao próprio X, que fecha com a animação de saída dele.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  useEffect(() => {
    const fechar = (e: MouseEvent) => {
      const alvo = e.target as HTMLElement;
      const item = alvo.closest('[data-sonner-toast]');
      // Botão de ação ou o próprio X: deixa o Sonner tratar.
      if (!item || alvo.closest('button')) return;
      item.querySelector<HTMLButtonElement>('[data-close-button]')?.click();
    };
    document.addEventListener('click', fechar);
    return () => document.removeEventListener('click', fechar);
  }, []);

  return (
    <Sonner
      theme="light"
      position="bottom-right"
      expand={false}
      closeButton
      duration={4000}
      gap={8}
      visibleToasts={3}
      className="toaster group"
      style={{ fontFamily: 'var(--font-sans)' }}
      toastOptions={{
        classNames: {
          toast:
            'group toast cursor-pointer !rounded-2xl !border !border-border/80 !bg-card !text-card-foreground !shadow-lg !font-sans !pr-10',
          title: '!font-semibold !text-sm',
          description: '!text-muted-foreground !text-xs',
          actionButton: '!rounded-xl !bg-primary !text-primary-foreground !font-semibold',
          cancelButton: '!rounded-xl !bg-muted !text-muted-foreground !font-semibold',
          closeButton:
            '!left-auto !right-2.5 !top-2.5 !transform-none !h-6 !w-6 !rounded-lg !border-0 !bg-transparent !text-current opacity-60 hover:opacity-100 hover:!bg-foreground/5',
          success:
            '!bg-success-subtle !text-success-strong !border-success/30 [&>svg]:!text-success-strong',
          error:
            '!bg-destructive-subtle !text-destructive-strong !border-destructive/30 [&>svg]:!text-destructive-strong',
          warning:
            '!bg-warning-subtle !text-warning-strong !border-warning/30 [&>svg]:!text-warning-strong',
          info: '!bg-info-subtle !text-info-strong !border-info/30 [&>svg]:!text-info-strong',
        },
      }}
      {...props}
    />
  );
};

export { Toaster, toast };
