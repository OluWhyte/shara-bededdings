import Skeleton from '@/components/ui/Skeleton';

/** Placeholder matching the dimensions and flat-edge styling of `ProductCard`. */
export default function ProductCardSkeleton({ className = '' }: { className?: string }) {
  return (
    <Skeleton
      square
      bordered={false}
      className={`flex h-full flex-col overflow-hidden ${className}`.trim()}
    >
      <div className="aspect-[4/3] bg-canvas" />
      <div className="flex flex-1 flex-col gap-1 p-4">
        <div className="h-5 w-2/3 rounded-chip bg-canvas" />
        <div className="h-4 w-full rounded-chip bg-canvas" />
        <div className="h-4 w-full rounded-chip bg-canvas" />
        <div className="h-4 w-4/5 rounded-chip bg-canvas" />
        <div className="mt-auto flex items-baseline gap-2 pt-3">
          <div className="h-5 w-20 rounded-chip bg-canvas" />
          <div className="h-4 w-12 rounded-chip bg-canvas" />
        </div>
        <div className="mt-1.5 h-3 w-28 rounded-chip bg-canvas" />
      </div>
    </Skeleton>
  );
}
