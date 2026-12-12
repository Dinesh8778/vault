import type { Person } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { CreatePersonInput, UpdatePersonInput } from "@/lib/validation/people";
import { ServiceError } from "./errors";

export interface PersonDTO {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

function toPersonDTO(person: Person): PersonDTO {
  return {
    id: person.id,
    name: person.name,
    phone: person.phone,
    notes: person.notes,
    isActive: person.isActive,
    createdAt: person.createdAt.toISOString(),
    updatedAt: person.updatedAt.toISOString(),
  };
}

export async function listPeople(options?: {
  includeInactive?: boolean;
}): Promise<PersonDTO[]> {
  const includeInactive = options?.includeInactive ?? false;
  const rows = await prisma.person.findMany({
    where: includeInactive ? undefined : { isActive: true },
    orderBy: [{ name: "asc" }],
  });
  return rows.map(toPersonDTO);
}

export async function createPerson(input: CreatePersonInput): Promise<PersonDTO> {
  const existing = await prisma.person.findFirst({
    where: { name: { equals: input.name, mode: "insensitive" } },
  });
  if (existing) {
    if (!existing.isActive) {
      throw new ServiceError(
        409,
        "PERSON_ARCHIVED",
        `Person "${existing.name}" is archived. Restore them from Settings instead.`
      );
    }
    throw new ServiceError(
      409,
      "PERSON_EXISTS",
      `Person "${existing.name}" already exists.`
    );
  }

  const created = await prisma.person.create({
    data: {
      name: input.name,
      phone: input.phone,
      notes: input.notes,
    },
  });
  return toPersonDTO(created);
}

export async function updatePerson(
  id: string,
  input: UpdatePersonInput
): Promise<PersonDTO> {
  const existing = await prisma.person.findUnique({ where: { id } });
  if (!existing) {
    throw new ServiceError(404, "PERSON_NOT_FOUND", "Person not found.");
  }

  if (input.name && input.name.toLowerCase() !== existing.name.toLowerCase()) {
    const conflict = await prisma.person.findFirst({
      where: {
        id: { not: id },
        name: { equals: input.name, mode: "insensitive" },
      },
    });
    if (conflict) {
      throw new ServiceError(
        409,
        "PERSON_EXISTS",
        `Another person named "${conflict.name}" already exists.`
      );
    }
  }

  const updated = await prisma.person.update({
    where: { id },
    data: {
      name: input.name ?? existing.name,
      phone: input.phone !== undefined ? input.phone : existing.phone,
      notes: input.notes !== undefined ? input.notes : existing.notes,
      isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
    },
  });
  return toPersonDTO(updated);
}

export async function deletePerson(id: string): Promise<{ deleted: true; id: string }> {
  const existing = await prisma.person.findUnique({
    where: { id },
    select: { id: true, name: true },
  });
  if (!existing) {
    throw new ServiceError(404, "PERSON_NOT_FOUND", "Person not found.");
  }

  const [shareCount, paidTxCount, settlementCount, advanceCount, repaymentCount] =
    await Promise.all([
      prisma.transactionShare.count({ where: { personId: id } }),
      prisma.transaction.count({ where: { paidByPersonId: id } }),
      prisma.settlement.count({ where: { personId: id } }),
      prisma.advance.count({ where: { personId: id, isDeleted: false } }),
      prisma.advanceRepayment.count({ where: { personId: id, isDeleted: false } }),
    ]);

  if (
    shareCount > 0 ||
    paidTxCount > 0 ||
    settlementCount > 0 ||
    advanceCount > 0 ||
    repaymentCount > 0
  ) {
    throw new ServiceError(
      409,
      "PERSON_HAS_HISTORY",
      `Person "${existing.name}" has shared expense or settlement history and can only be deactivated, never deleted.`
    );
  }

  await prisma.person.delete({ where: { id } });
  return { deleted: true, id };
}
