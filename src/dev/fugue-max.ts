interface ID {
  sender: string;
  counter: number;
}

interface Node<T> {
  id: ID;
  value: T | null;
  isDeleted: boolean;
  parent: Node<T> | null;
  side: "L" | "R";
  leftChildren: Node<T>[];
  rightChildren: Node<T>[];
  size: number;
  rightOrigin?: Node<T> | null;
}

interface InsertMessage<T> {
  type: "insert";
  id: ID;
  value: T;
  parent: ID;
  side: "L" | "R";
  rightOrigin?: ID | null;
}

interface DeleteMessage {
  type: "delete";
  id: ID;
}

export type FugueMessage<T> = InsertMessage<T> | DeleteMessage;

class Tree<T> {
  readonly root: Node<T>;
  private readonly nodesByID = new Map<string, Node<T>[]>();

  constructor() {
    this.root = {
      id: { sender: "", counter: 0 },
      value: null,
      isDeleted: true,
      parent: null,
      side: "R",
      leftChildren: [],
      rightChildren: [],
      size: 0,
    };
    this.nodesByID.set("", [this.root]);
  }

  hasID(id: ID): boolean {
    const bySender = this.nodesByID.get(id.sender);
    if (bySender == null) return false;
    return bySender[id.counter] != null;
  }

  addNode(
    id: ID,
    value: T,
    parent: Node<T>,
    side: "L" | "R",
    rightOriginID?: ID | null,
  ): boolean {
    if (this.hasID(id)) return false;

    const node: Node<T> = {
      id,
      value,
      isDeleted: false,
      parent,
      side,
      leftChildren: [],
      rightChildren: [],
      size: 0,
    };
    if (rightOriginID !== undefined) {
      node.rightOrigin = rightOriginID === null ? null : this.getByID(rightOriginID);
    }

    let bySender = this.nodesByID.get(id.sender);
    if (bySender === undefined) {
      bySender = [];
      this.nodesByID.set(id.sender, bySender);
    }
    bySender.push(node);

    this.insertIntoSiblings(node);
    this.updateSize(node, 1);
    return true;
  }

  private insertIntoSiblings(node: Node<T>): void {
    const parent = node.parent!;
    if (node.side === "R") {
      const rightSibs = parent.rightChildren;
      let i = 0;
      for (; i < rightSibs.length; i++) {
        const sib = rightSibs[i]!;
        if (
          !(
            this.isLess(node.rightOrigin!, sib.rightOrigin!) ||
            (node.rightOrigin === sib.rightOrigin &&
              node.id.sender > sib.id.sender)
          )
        ) {
          break;
        }
      }
      rightSibs.splice(i, 0, node);
    } else {
      const leftSibs = parent.leftChildren;
      let i = 0;
      for (; i < leftSibs.length; i++) {
        if (!(node.id.sender > leftSibs[i]!.id.sender)) break;
      }
      leftSibs.splice(i, 0, node);
    }
  }

  private isLess(a: Node<T> | null, b: Node<T> | null): boolean {
    if (a === b) return false;
    if (a === null) return false;
    if (b === null) return true;

    const aDepth = this.depth(a);
    const bDepth = this.depth(b);
    let aAnc = a;
    let bAnc = b;
    if (aDepth > bDepth) {
      let lastSide: "L" | "R" = "R";
      for (let i = aDepth; i > bDepth; i--) {
        lastSide = aAnc.side;
        aAnc = aAnc.parent!;
      }
      if (aAnc === b) return lastSide === "L";
    }
    if (bDepth > aDepth) {
      let lastSide: "L" | "R" = "R";
      for (let i = bDepth; i > aDepth; i--) {
        lastSide = bAnc.side;
        bAnc = bAnc.parent!;
      }
      if (bAnc === a) return lastSide === "R";
    }

    while (aAnc.parent !== bAnc.parent) {
      aAnc = aAnc.parent!;
      bAnc = bAnc.parent!;
    }
    if (aAnc.side !== bAnc.side) return aAnc.side === "L";
    const siblings =
      aAnc.side === "L" ? aAnc.parent!.leftChildren : aAnc.parent!.rightChildren;
    return siblings.indexOf(aAnc) < siblings.indexOf(bAnc);
  }

  private depth(node: Node<T>): number {
    let d = 0;
    for (let cur = node; cur.parent !== null; cur = cur.parent) d++;
    return d;
  }

  updateSize(node: Node<T>, delta: number): void {
    for (let anc: Node<T> | null = node; anc !== null; anc = anc.parent) {
      anc.size += delta;
    }
  }

  getByID(id: ID): Node<T> {
    const bySender = this.nodesByID.get(id.sender);
    if (bySender !== undefined) {
      const node = bySender[id.counter];
      if (node !== undefined) return node;
    }
    throw new Error("Unknown ID: " + JSON.stringify(id));
  }

  getByIndex(node: Node<T>, index: number): Node<T> {
    if (index < 0 || index >= node.size) {
      throw new Error(`Index out of range: ${index} (size: ${node.size})`);
    }
    let remaining = index;
    recurse: while (true) {
      for (const child of node.leftChildren) {
        if (remaining < child.size) {
          node = child;
          continue recurse;
        }
        remaining -= child.size;
      }
      if (!node.isDeleted) {
        if (remaining === 0) return node;
        remaining--;
      }
      for (const child of node.rightChildren) {
        if (remaining < child.size) {
          node = child;
          continue recurse;
        }
        remaining -= child.size;
      }
      throw new Error("Index in range but not found");
    }
  }

  leftmostDescendant(node: Node<T>): Node<T> {
    let desc = node;
    for (; desc.leftChildren.length !== 0; desc = desc.leftChildren[0]!) {}
    return desc;
  }

  nextNonDescendant(node: Node<T>): Node<T> | null {
    let current = node;
    while (current.parent !== null) {
      const siblings =
        current.side === "L"
          ? current.parent.leftChildren
          : current.parent.rightChildren;
      const i = siblings.indexOf(current);
      if (i < siblings.length - 1) {
        return this.leftmostDescendant(siblings[i + 1]!);
      } else if (current.side === "L") {
        return current.parent;
      }
      current = current.parent;
    }
    return null;
  }

  *traverse(node: Node<T>): IterableIterator<T> {
    let current = node;
    const stack: { side: "L" | "R"; childIndex: number }[] = [
      { side: "L", childIndex: 0 },
    ];
    while (true) {
      const top = stack[stack.length - 1]!;
      const children =
        top.side === "L" ? current.leftChildren : current.rightChildren;
      if (top.childIndex === children.length) {
        if (top.side === "L") {
          if (!current.isDeleted) yield current.value!;
          top.side = "R";
          top.childIndex = 0;
        } else {
          if (current.parent === null) return;
          current = current.parent;
          stack.pop();
        }
      } else {
        const child = children[top.childIndex]!;
        top.childIndex++;
        if (child.size > 0) {
          current = child;
          stack.push({ side: "L", childIndex: 0 });
        }
      }
    }
  }
}

export class FugueMaxSimple<T> {
  private readonly tree: Tree<T>;
  private counter = 0;
  readonly replicaID: string;
  private msgsInCausalOrder: FugueMessage<T>[] = [];

  constructor(replicaID: string) {
    this.replicaID = replicaID;
    this.tree = new Tree<T>();
  }

  insert(index: number, ...values: T[]): void {
    for (let i = 0; i < values.length; i++) {
      this.insertOne(index + i, values[i]!);
    }
  }

  private insertOne(index: number, value: T): void {
    const id = { sender: this.replicaID, counter: this.counter };
    this.counter++;
    const leftOrigin =
      index === 0
        ? this.tree.root
        : this.tree.getByIndex(this.tree.root, index - 1);

    let msg: InsertMessage<T>;
    if (leftOrigin.rightChildren.length === 0) {
      msg = { type: "insert", id, value, parent: leftOrigin.id, side: "R" };
      const rightOrigin = this.tree.nextNonDescendant(leftOrigin);
      msg.rightOrigin = rightOrigin === null ? null : rightOrigin.id;
    } else {
      const rightOrigin = this.tree.leftmostDescendant(
        leftOrigin.rightChildren[0]!,
      );
      msg = { type: "insert", id, value, parent: rightOrigin.id, side: "L" };
    }

    this.receive(msg);
  }

  delete(startIndex: number, count = 1): void {
    for (let i = 0; i < count; i++) this.deleteOne(startIndex);
  }

  private deleteOne(index: number): void {
    const node = this.tree.getByIndex(this.tree.root, index);
    this.receive({ type: "delete", id: node.id });
  }

  receive(msg: FugueMessage<T>): void {
    let applied = false;
    if (msg.type === "insert") {
      applied = this.tree.addNode(
        msg.id,
        msg.value,
        this.tree.getByID(msg.parent),
        msg.side,
        msg.rightOrigin,
      );
    } else {
      if (this.tree.hasID(msg.id)) {
        const node = this.tree.getByID(msg.id);
        if (!node.isDeleted) {
          node.value = null;
          node.isDeleted = true;
          this.tree.updateSize(node, -1);
          applied = true;
        }
      }
    }
    if (applied) this.msgsInCausalOrder.push(msg);
  }

  get length(): number {
    return this.tree.root.size;
  }

  toArray(): T[] {
    return [...this.tree.traverse(this.tree.root)];
  }

  text(this: FugueMaxSimple<string>): string {
    return this.toArray().join("");
  }

  save(): FugueMessage<T>[] {
    return this.msgsInCausalOrder.slice();
  }

  mergeFrom(other: FugueMaxSimple<T>): void {
    for (const msg of other.save()) this.receive(msg);
  }
}
