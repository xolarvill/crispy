import { InspirationLibrary } from "./components/InspirationLibrary";

export default function InspirationsPage({
  notify,
}: {
  notify: (message: string) => void;
}) {
  return (
    <div className="inspirations-page">
      <InspirationLibrary mode="manage" demo={false} notify={notify} />
    </div>
  );
}
