import { LogoMark } from "@/components/store/shell/logo";
import { getSettings } from "@/lib/settings";

/**
 * The mark and the shop's name, for the back office's header and its sign-in
 * page. Settings are a Cache Function, so this is part of the static shell.
 */
export async function AdminBrand() {
  const { name } = await getSettings();
  return (
    <>
      <LogoMark />
      {name}
    </>
  );
}
