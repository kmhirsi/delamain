const head = (is) => ({ n: is.n, title: is.title, state: is.state, status: is.item?.status ?? null });

function unitOfIssue({ body }) {
  const unit = /^unit:[ \t]*(?<name>\S+)/imu.exec(body ?? '')?.groups.name;
  return unit ? { unit } : {};
}

export function boardJson(parent, children) {
  return {
    parent: head(parent),
    children: children.map((c) => ({
      ...head(c),
      planned: c.item?.planned ?? null,
      rounds: c.item?.rounds ?? null,
      cost: c.item?.cost ?? null,
      openBlockers: c.openBlockers,
      ...unitOfIssue(c),
    })),
  };
}
