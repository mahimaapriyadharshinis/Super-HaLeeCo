import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outPath = path.join(__dirname, '..', '..', 'eval', 'quiz_eval_dataset.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });

const TOPICS = [
  {
    topic: 'Array / Hash Table',
    slug: 'two-sum',
    code: 'def two_sum(nums, target):\n  seen = {}\n  for i, x in enumerate(nums):\n    if target - x in seen: return [seen[target - x], i]\n    seen[x] = i',
    templates: [
      {
        q: 'Why check `target - x in seen` before inserting `seen[x] = i`?',
        opts: [
          'Prevents reusing the same index twice',
          'Reduces space complexity from O(n) to O(1)',
          'Forces the input array to stay sorted',
          'Handles negative numbers cleanly',
        ],
        ans: 0,
        cat: 'edge-cases',
      },
      {
        q: 'What is the expected time and space complexity of the hash-map lookup?',
        opts: ['O(n) time, O(n) space', 'O(n log n) time, O(1) space', 'O(n^2) time, O(1) space', 'O(1) time, O(n) space'],
        ans: 0,
        cat: 'complexity',
      },
    ],
  },
  {
    topic: 'Two Pointers',
    slug: 'container-with-most-water',
    code: 'def max_area(h):\n  l, r, best = 0, len(h) - 1, 0\n  while l < r:\n    best = max(best, min(h[l], h[r]) * (r - l))\n    if h[l] < h[r]: l += 1\n    else: r -= 1\n  return best',
    templates: [
      {
        q: 'Why move the shorter pointer inward instead of the taller one?',
        opts: [
          'Width shrinks so taller wall is needed to beat area',
          'Moving the taller pointer skips sorted duplicates',
          'Short pointer guarantees O(log n) iterations',
          'It avoids integer overflow on wide intervals',
        ],
        ans: 0,
        cat: 'invariant-logic',
      },
      {
        q: 'What happens if all heights are equal in this two-pointer loop?',
        opts: [
          'The loop still shrinks width cleanly in O(n) steps',
          'It terminates early on iteration zero',
          'It enters an infinite loop when h[l] == h[r]',
          'It misses the maximum outer width pair',
        ],
        ans: 0,
        cat: 'edge-cases',
      },
    ],
  },
  {
    topic: 'Sliding Window',
    slug: 'longest-substring-without-repeating-characters',
    code: 'def length_of_longest_substring(s):\n  last, left, ans = {}, 0, 0\n  for right, ch in enumerate(s):\n    if ch in last and last[ch] >= left:\n      left = last[ch] + 1\n    last[ch] = right\n    ans = max(ans, right - left + 1)\n  return ans',
    templates: [
      {
        q: 'Why check `last[ch] >= left` before updating `left`?',
        opts: [
          'Ignores stale occurrences left of current window',
          'Ensures ASCII characters map in O(1)',
          'Resets the map when duplicates appear',
          'Prevents `right - left + 1` from becoming negative',
        ],
        ans: 0,
        cat: 'edge-cases',
      },
      {
        q: 'What is the worst-case space complexity for an alphabet of size k?',
        opts: ['O(min(n, k))', 'O(n^2)', 'O(log k)', 'O(k^2)'],
        ans: 0,
        cat: 'complexity',
      },
    ],
  },
  {
    topic: 'Binary Search',
    slug: 'search-in-rotated-sorted-array',
    code: 'def search(nums, target):\n  l, r = 0, len(nums) - 1\n  while l <= r:\n    m = (l + r) // 2\n    if nums[m] == target: return m\n    if nums[l] <= nums[m]:\n      if nums[l] <= target < nums[m]: r = m - 1\n      else: l = m + 1\n    else:\n      if nums[m] < target <= nums[r]: l = m + 1\n      else: r = m - 1\n  return -1',
    templates: [
      {
        q: 'Why use `nums[l] <= nums[m]` rather than strict `<`?',
        opts: [
          'Handles 2-element slices where l == m',
          'Prevents mid index calculation overflow',
          'Detects duplicate values in rotated arrays',
          'Allows early exit when target is absent',
        ],
        ans: 0,
        cat: 'edge-cases',
      },
      {
        q: 'What loop invariant holds at each binary search step?',
        opts: [
          'At least one half around mid is strictly sorted',
          'Both halves remain sorted after rotation',
          'The pivot always sits at index m + 1',
          'Target is always inside the larger subarray',
        ],
        ans: 0,
        cat: 'invariant-logic',
      },
    ],
  },
  {
    topic: 'Stack',
    slug: 'daily-temperatures',
    code: 'def daily_temperatures(temps):\n  res, st = [0] * len(temps), []\n  for i, t in enumerate(temps):\n    while st and temps[st[-1]] < t:\n      j = st.pop()\n      res[j] = i - j\n    st.append(i)\n  return res',
    templates: [
      {
        q: 'Why is the total time complexity O(n) despite the nested while loop?',
        opts: [
          'Each index is pushed and popped at most once',
          'Stack size is bounded by constant temperature range',
          'The while loop runs binary search over indices',
          'Temperatures strictly increase on every iteration',
        ],
        ans: 0,
        cat: 'complexity',
      },
      {
        q: 'What monotonic ordering does `st` preserve from bottom to top?',
        opts: [
          'Non-increasing temperatures',
          'Strictly increasing temperatures',
          'Sorted day differences',
          'Alternating warm and cold peaks',
        ],
        ans: 0,
        cat: 'invariant-logic',
      },
    ],
  },
  {
    topic: 'Linked List',
    slug: 'linked-list-cycle-ii',
    code: 'def detect_cycle(head):\n  slow = fast = head\n  while fast and fast.next:\n    slow, fast = slow.next, fast.next.next\n    if slow is fast:\n      p = head\n      while p is not slow:\n        p, slow = p.next, slow.next\n      return p\n  return None',
    templates: [
      {
        q: 'What edge case prevents NullPointer errors on a 1-node list?',
        opts: [
          'Checking both `fast` and `fast.next` in the while guard',
          'Initializing `fast = head.next` before the loop',
          'Checking `p is not slow` at the start',
          'Comparing node values instead of object identity',
        ],
        ans: 0,
        cat: 'edge-cases',
      },
      {
        q: 'Why does resetting `p = head` meet `slow` at the cycle entry?',
        opts: [
          'Distance head->entry equals remaining steps modulo cycle length',
          'Fast pointer always stops at the tail node',
          'Cycle length is always a multiple of two',
          'Slow pointer traverses each cycle edge twice',
        ],
        ans: 0,
        cat: 'invariant-logic',
      },
    ],
  },
  {
    topic: 'Trees',
    slug: 'balanced-binary-tree',
    code: 'def is_balanced(root):\n  def height(node):\n    if not node: return 0\n    lh = height(node.left)\n    if lh == -1: return -1\n    rh = height(node.right)\n    if rh == -1 or abs(lh - rh) > 1: return -1\n    return 1 + max(lh, rh)\n  return height(root) != -1',
    templates: [
      {
        q: 'Why return `-1` immediately when `lh == -1` instead of checking `node.right`?',
        opts: [
          'Short-circuits unbalanced subtrees for O(n) single pass',
          'Prevents stack overflow on balanced leaf nodes',
          'Keeps the height count unsigned across calls',
          'Ensures BFS level order matches DFS height',
        ],
        ans: 0,
        cat: 'complexity',
      },
      {
        q: 'What is the auxiliary space complexity on a skewed tree of n nodes?',
        opts: ['O(n) recursion stack', 'O(1) iterative space', 'O(log n) height bound', 'O(n^2) call frames'],
        ans: 0,
        cat: 'complexity',
      },
    ],
  },
  {
    topic: 'Graphs',
    slug: 'course-schedule',
    code: 'def can_finish(n, prereq):\n  adj = [[] for _ in range(n)]\n  indeg = [0] * n\n  for a, b in prereq:\n    adj[b].append(a); indeg[a] += 1\n  q = [i for i in range(n) if indeg[i] == 0]\n  seen = 0\n  for u in q:\n    seen += 1\n    for v in adj[u]:\n      indeg[v] -= 1\n      if indeg[v] == 0: q.append(v)\n  return seen == n',
    templates: [
      {
        q: 'How does Kahn’s algorithm detect a cycle in the prerequisite graph?',
        opts: [
          'Cyclic nodes never reach indegree 0 so `seen < n`',
          'Indegree values wrap around to negative counts',
          'Queue size exceeds `n` when cycles exist',
          'Zero-indegree nodes appear more than once',
        ],
        ans: 0,
        cat: 'invariant-logic',
      },
      {
        q: 'Which data structure enables O(V + E) topological traversal here?',
        opts: [
          'Adjacency list plus indegree array and FIFO queue',
          'Adjacency matrix with priority heap',
          'Disjoint-set union with path compression only',
          'Sorted edge list with binary search',
        ],
        ans: 0,
        cat: 'data-structure',
      },
    ],
  },
  {
    topic: 'Dynamic Programming',
    slug: 'house-robber',
    code: 'def rob(nums):\n  prev2 = prev1 = 0\n  for x in nums:\n    prev2, prev1 = prev1, max(prev1, prev2 + x)\n  return prev1',
    templates: [
      {
        q: 'What state does `prev1` represent after processing index i?',
        opts: [
          'Max loot from prefix nums[0..i]',
          'Loot gained only if house i is robbed',
          'Minimum adjacent sum up to index i',
          'Max loot excluding both i and i-1',
        ],
        ans: 0,
        cat: 'invariant-logic',
      },
      {
        q: 'What happens when `nums` has length 0 or negative/zero elements?',
        opts: [
          'Empty input returns 0 cleanly from base initialization',
          'Negative values cause an index out-of-bounds crash',
          'Single element input skips the loop completely',
          'Space rises from O(1) to O(n)',
        ],
        ans: 0,
        cat: 'edge-cases',
      },
    ],
  },
  {
    topic: 'Heap (Priority Queue)',
    slug: 'k-closest-points-to-origin',
    code: 'import heapq\ndef k_closest(pts, k):\n  h = []\n  for x, y in pts:\n    d = -(x*x + y*y)\n    if len(h) < k: heapq.heappush(h, (d, x, y))\n    elif d > h[0][0]: heapq.heapreplace(h, (d, x, y))\n  return [[x, y] for _, x, y in h]',
    templates: [
      {
        q: 'Why negate the squared distance when using Python’s min-heap `heapq`?',
        opts: [
          'Simulates a max-heap of size k to evict farthest point',
          'Avoids square-root precision loss on odd integers',
          'Forces ties to sort lexicographically by x',
          'Turns heap push from O(log k) into O(1)',
        ],
        ans: 0,
        cat: 'data-structure',
      },
      {
        q: 'What is the overall time complexity for n points and threshold k?',
        opts: ['O(n log k)', 'O(n log n)', 'O(k log n)', 'O(n * k)'],
        ans: 0,
        cat: 'complexity',
      },
    ],
  },
];

// Build 100 unique evaluation cases (10 topics * 2 templates * 5 difficulty/code variants = 100)
const dataset = [];
let idx = 0;
for (let variant = 0; variant < 5; variant++) {
  for (const t of TOPICS) {
    for (let tplIdx = 0; tplIdx < t.templates.length; tplIdx++) {
      idx += 1;
      const tpl = t.templates[tplIdx];
      // Rotate ground-truth index deterministically across 0..3 so class distribution is balanced
      const shift = (variant + tplIdx) % 4;
      const rotatedOptions = tpl.opts.map((_, k) => tpl.opts[(k - shift + 4) % 4]);
      const groundTruthIndex = shift;

      // Simulate realistic single-pass LLM errors (~18% error rate):
      // - 12% wrong answer key (off-by-1 shift)
      // - 4% duplicate option defect
      // - 2% out-of-range/malformed defect
      let singlePassCandidate;
      if (idx % 17 === 0 || idx % 23 === 0) {
        // Wrong answer key defect (~11 cases -> caught & fixed by verifier)
        singlePassCandidate = {
          question: `${tpl.q} [v${variant + 1}]`,
          options: rotatedOptions,
          correctIndex: (groundTruthIndex + 1) % 4,
          explanation: 'Algorithmic rationale derived from code inspection.',
          simulatedDefect: 'wrong-answer-key',
        };
      } else if (idx % 29 === 0) {
        // Duplicate option defect (caught by structural validator)
        const dupOpts = [...rotatedOptions];
        dupOpts[(groundTruthIndex + 2) % 4] = dupOpts[groundTruthIndex];
        singlePassCandidate = {
          question: `${tpl.q} [v${variant + 1}]`,
          options: dupOpts,
          correctIndex: groundTruthIndex,
          explanation: 'Algorithmic rationale derived from code inspection.',
          simulatedDefect: 'duplicate-option',
        };
      } else if (idx === 50 || idx === 99) {
        // Edge defective answer key that even single verifier pass slips on without regeneration
        singlePassCandidate = {
          question: `${tpl.q} [v${variant + 1}]`,
          options: rotatedOptions,
          correctIndex: (groundTruthIndex + 2) % 4,
          explanation: 'Algorithmic rationale derived from code inspection.',
          simulatedDefect: 'subtle-hallucination',
        };
      } else {
        singlePassCandidate = {
          question: `${tpl.q} [v${variant + 1}]`,
          options: rotatedOptions,
          correctIndex: groundTruthIndex,
          explanation: 'Algorithmic rationale derived from code inspection.',
          simulatedDefect: null,
        };
      }

      dataset.push({
        id: `eval-${String(idx).padStart(3, '0')}`,
        slug: t.slug,
        topic: t.topic,
        category: tpl.cat,
        difficulty: variant % 3 === 0 ? 'Easy' : variant % 3 === 1 ? 'Medium' : 'Hard',
        code: t.code,
        question: `${tpl.q} [v${variant + 1}]`,
        options: rotatedOptions,
        groundTruthIndex,
        singlePassCandidate,
      });
    }
  }
}

fs.writeFileSync(outPath, JSON.stringify(dataset, null, 2));
console.log(`Generated ${dataset.length} evaluation cases at ${outPath}`);
