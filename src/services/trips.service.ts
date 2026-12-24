import { prisma } from "@/lib/db";
import type { CreateTripInput } from "@/lib/validation/trips";

export interface TripDTO {
  id: string;
  slug: string;
  name: string;
}

function slugifyTripName(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "trip"
  );
}

/**
 * Returns all trips ordered cleanly by name. Read-only: default trips are seeded
 * by prisma/seed.ts.
 */
export async function listTrips(): Promise<TripDTO[]> {
  return prisma.tripEvent.findMany({
    orderBy: [{ name: "asc" }],
    select: { id: true, slug: true, name: true },
  });
}

/**
 * Creates or returns an existing TripEvent by normalized slug/name.
 */
export async function createOrGetTrip(input: CreateTripInput): Promise<TripDTO> {
  const cleaned = input.name.trim().replace(/\s+/g, " ");
  const slug = slugifyTripName(cleaned);

  const existing = await prisma.tripEvent.findFirst({
    where: {
      OR: [{ slug }, { name: { equals: cleaned, mode: "insensitive" } }],
    },
    select: { id: true, slug: true, name: true },
  });

  if (existing) {
    return existing;
  }

  return prisma.tripEvent.create({
    data: { slug, name: cleaned },
    select: { id: true, slug: true, name: true },
  });
}
