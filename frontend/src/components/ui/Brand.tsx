export function Brand({ as: Tag = "span" }: { as?: "span" | "h1" }) {
  return (
    <Tag className="flex items-center gap-2 text-lg font-bold text-fg">
      <img src="/logo.svg" alt="" className="size-8" />
      discodrilo
    </Tag>
  );
}
