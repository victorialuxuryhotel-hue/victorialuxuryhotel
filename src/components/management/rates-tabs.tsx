import { TabNav } from "@/components/ui/tab-nav";

const ITEMS = [
  { value: "types", label: "Room types", href: "/app/rooms/categories" },
  { value: "photos", label: "Website photos", href: "/app/rooms/categories/photos" },
];

/** Room types | Website photos (design R302): tabs switch what the page shows; each is its own address. Leave out `current` in a loading fallback. */
export function RatesTabs({ current }: { current?: "types" | "photos" }) {
  return <TabNav label="Rates & room types" items={ITEMS} current={current} className="mx-4 mt-4 lg:mx-8" />;
}
