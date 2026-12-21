---
layout: post
title: Towards Efficient Code Generation
date: 2026-12-21 12:00:00+0800
description: From Evaluation to Optimization at Scale
tags: code talk
categories: academia
related_posts: false
featured: false
slides_pdf: /assets/pdf/towards-efficient-code-generation.pdf
slide_dir: /assets/img/blog/2026/12/towards-efficient-code-generation
_styles: |
  .talk-links {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: .5rem 1rem;
    margin: 1.5rem 0 1rem;
  }
  .talk-links span {
    display: flex;
    flex-wrap: wrap;
    gap: .5rem 1rem;
  }
  .talk-slide {
    margin: 2.5rem 0 1.25rem;
    scroll-margin-top: 5rem;
  }
  .talk-slide:first-of-type, #markdown-content h2 + .talk-slide {
    margin-top: 1rem;
  }
  #markdown-content h2 {
    margin-top: 3rem;
  }
  #markdown-content > p {
    max-width: 78ch;
    margin-inline: auto;
    font-size: 1.0625rem;
    line-height: 1.65;
    text-wrap: pretty;
  }
---

<nav class="talk-links" aria-label="Talk sections and slides">
  <span>
    <a href="#measure">Measure</a>
    <a href="#trust">Trust</a>
    <a href="#learn">Learn</a>
    <a href="#deploy">Deploy</a>
  </span>
  <span>
    <a href="{{ page.slides_pdf | relative_url }}">Open slides (PDF)</a>
    <a href="{{ page.slides_pdf | relative_url }}" download>Download PDF</a>
  </span>
</nav>

{% include talk-slide.liquid number=1 alt="Towards Efficient Code Generation. From Evaluation to Optimization at Scale. Mingzhe Du, Nanyang Technological University." %}

Suppose a coding assistant gives you a function that passes every test. You ask it to make the function faster. It returns a different implementation, and every test passes again. **Which version would you ship?** The test runner has told you exactly the same thing twice.

That second request is where my research begins. I want a model to recognize when an edit helped, use that evidence to choose its next edit, and stop when another attempt would cost more than it could save.

{% include talk-slide.liquid number=2 alt="Two sorting programs pass 100 out of 100 tests. Pairwise sorting takes 5,714 ms and quicksort takes 121 ms." %}

Take the two sorting programs above. The nested loops on the left compare every pair of positions, even if the array already happens to be sorted. For 10,000 integers, that means 49,995,000 comparisons. The quicksort implementation on the right partitions the array, then works on the smaller pieces independently.

In this example, the first program took 5,714 ms and the second took 121 ms. That's a **47× gap in runtime** behind two identical scores of 100 out of 100. The size of the gap depends on the workload. If your arrays usually contain five elements, which implementation would you expect to win? I'd want to time both on those arrays before answering.

{% include talk-slide.liquid number=3 alt="Four research questions about measuring runtime, testing the checker, learning from feedback, and deploying changes to live services." %}

Four questions follow from this example. What should I measure? How do I know the faster program still does the right work? What can a model learn from a run? And if we deploy its patch, how much CPU time will the service actually save?

The order matters. Suppose I accidentally leave duplicate integers out of the test suite. An implementation that discards duplicates before sorting could look very fast. If I reward the model for that result, I've given it a reason to repeat the mistake.

## Measuring the gap
{: #measure }

{% include talk-slide.liquid number=4 alt="The Yardstick. How much faster is one correct solution?" %}

What does a runtime of 121 ms tell us on its own? On a problem where most solutions finish in 10 ms, there's plenty of work left. On a problem where most take a second, the same number looks promising. A useful comparison starts by choosing a reference and running it under the same conditions.

I like to picture all the correct submissions to one problem lined up from fastest to slowest. My model submits a program. Where does it join the line? Now I can ask the same question about sorting a list, searching a graph, or parsing a file, even though the three tasks take very different amounts of time.

{% include talk-slide.liquid number=5 alt="Mercury compares solutions on 1,889 Python tasks. EffiBench-X covers six languages. SWE-Perf draws on 140 performance pull requests." %}

We built [Mercury](https://github.com/Elfsong/Mercury) around that idea, using human solutions to 1,889 Python tasks. [EffiBench-X](https://arxiv.org/abs/2505.13004) extended the comparison to six languages. Take the Python and Java results above. DeepSeek-R1 scored 67.3% in Python and 52.2% in Java. Each score compares the model with experts working in the same language. The model came closer to the Python experts, but we still have no basis for saying the Python program ran faster than the Java one.

In [SWE-Perf](https://swe-perf.github.io/), we started with 140 performance pull requests from real repositories. That changes the task in a subtle way. In the sorting problem, I handed the model the very function I wanted it to improve. In a repository, it first has to find where the time goes. It might discover that the caller sorts the same data on every request and that one well-placed edit can eliminate most of those calls.

## Can we trust a passing test?
{: #trust }

{% include talk-slide.liquid number=6 alt="The Forge. Can we trust our tests and scores?" %}

Go back to the program that drops duplicates. Give it `[3, 1, 2]` and it returns `[1, 2, 3]`. Give it `[3, 1, 3]` and the missing element becomes obvious. That second input tells me something about the test suite itself. I can put a known bug into the program and check whether the suite catches it.

On a GPU, even deciding what qualifies as a wrong answer takes care. Two correct implementations can add floating-point numbers in different orders and disagree slightly. A checker needs to allow that variation. How much room does that leave for a genuinely broken program to pass?

{% include talk-slide.liquid number=7 alt="CodeArena shares problems and tests. Measuring the Checker injects faults into CUDA kernels. ULT evaluates generated tests on 3,909 Python functions." %}

In [Measuring the Checker]({% post_url 2026-09-12-kernel_mutation %}), we found a softmax problem where a kernel could return zeros everywhere and still pass. The reference values were so small that zero fell inside the allowed error. Across 188 KernelBench problems, we identified 7,384 injected faults for which we had a concrete input that exposed the error. The official check missed **1,248 of them, or 16.9%**.

Two other projects look at who supplies the tests. In [CodeArena](https://aclanthology.org/2025.acl-demo.48/), the community can contribute problems, tests, and solutions to a shared judge. In [ULT](https://arxiv.org/abs/2508.00408), we ask how well models can write tests for 3,909 real Python functions. A useful test earns its place by exposing behavior the existing examples leave unexamined.

## Learning from a run
{: #learn }

{% include talk-slide.liquid number=8 alt="The Engine. Can a model improve through feedback?" %}

Imagine the model rewrites the inner loop of our sorter. The new code passes and shaves a few milliseconds off the runtime. It tries another small edit and gets almost the same timing. At what point should it abandon that loop and try a different algorithm?

This is what makes repeated attempts interesting to me. A single fast answer tells us what the model can produce. The sequence of attempts tells us whether it can use an unpromising result to change direction.

{% include talk-slide.liquid number=9 alt="Afterburner uses measured execution feedback. CodeScaler ranks candidates without running them. Mastermind trains a planner while keeping the executor fixed." %}

In [Afterburner]({% post_url 2025-05-26-afterburner %}), we run each attempt in a sandbox and give the model its runtime and memory measurements before it revises the code. Remember the line of human submissions? Our [Beyond-T score](https://arxiv.org/pdf/2505.23387#page=8) averages the model's position in that line across tasks, with higher scores for faster solutions. After ten rounds on Venus, the model trained with reinforcement learning scored **45.2%**, compared with **26.8%** for the same base model trained with supervised fine-tuning.

Running every candidate gets expensive. [CodeScaler](https://arxiv.org/abs/2602.17684) uses a learned reward model to rank candidates without executing them. In [Mastermind]({% post_url 2026-07-01-mastermind %}), we ask whether a model can learn which strategy to try next. We train a planner and keep the model that carries out the plan fixed. That lets us study how much of an improvement comes from choosing a better plan.

## When the workload is live
{: #deploy }

{% include talk-slide.liquid number=10 alt="The Impact. Do the gains carry over to live services?" %}

Suppose sorting accounts for 1% of a service's CPU time. Even if I could make sorting free, I'd save at most 1% of that CPU time. Now suppose a small change saves just 5% in a function that accounts for half the total. That modest edit saves 2.5% overall, assuming the rest of the work stays the same.

This changes where I start looking. The first thing I want to see is a profile of the service under real traffic. It tells me how often a function runs and how much of the total cost it accounts for. Those two numbers can completely reorder my list of optimization ideas.

{% include talk-slide.liquid number=11 alt="Production optimization at TikTok uses representative benchmarks, correctness checks, and repeated measurement. The team reports over one million CPU cores of cumulative capacity savings in six months." %}

At TikTok, our team uses traffic replay and profiling to build small benchmarks that reflect production workloads. We check each proposed change for correctness before we time it. The timing then guides the next edit. For a sorting routine, that would mean preserving the mix of array sizes and input patterns we see in the service, including the many small cases that might disappear from a benchmark built around one large example.

Over six months, our team recorded **more than one million CPU cores of cumulative capacity savings** across services. That's a team result across many changes. The diagrams above illustrate the process and contain no production data.

## When is another attempt worth it?

{% include talk-slide.liquid number=12 alt="Two DragStrip configurations pass 251 and 250 tasks. On 74 and 153 tasks respectively, they exceed ten times the reference speed. Other questions concern workload drift, targeted testing, and optimization cost." %}

The GPU example brings us back to the two sorting programs. In the [DragStrip]({{ '/assets/pdf/DragStrip.pdf' | relative_url }}) runs shown above, Sol 6.1 passed 251 tasks and Astra 6.2 passed 250. Now count the tasks on which each beat the GPU reference by more than 10×. Sol cleared that threshold on 74 tasks and Astra on 153. A one-task lead on correctness became a **79-task deficit on speed**.

Where should an agent spend its next attempt? If the workload has changed, collecting a fresh profile may help more than generating another patch. If two implementations disagree on a rare input, finding that input may be the best use of the next run. And if a patch saves a microsecond per call, the number of calls it will serve determines how much we can afford to spend finding it.

{% include talk-slide.liquid number=13 alt="Closing question. Which part of your workload would you optimize first?" %}

So which sorting program would I ship? If the opening measurements reflect the real workload and quicksort passes the duplicate test, I'd choose quicksort. But if every request reads the same list, I'd sort it once when the data changes and reuse the result. I had to look one level up the call stack to see that third option.

If you had one more run to spend on your own code, **which part of your workload would you optimize first?**
