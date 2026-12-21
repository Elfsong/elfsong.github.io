---
layout: post
title: Towards Efficient Code Generation
date: 2026-12-21 12:00:00+0800
description: From Evaluation to Optimization at Scale
tags: code talk
categories: academia
related_posts: false
featured: false
---

Two sorting programs pass the same 100 tests. One compares every pair of integers and takes 5,714 ms. Quicksort takes 121 ms. The pass rate hides a **47× gap in runtime**.

How can we teach a model to close that gap? In this talk, I show how we measure efficiency across languages and repositories, [test the checkers themselves]({% post_url 2026-09-12-kernel_mutation %}), and [use execution feedback]({% post_url 2025-05-26-afterburner %}) to train models to write faster code.

I finish with our work at TikTok, where we build benchmarks from production traffic and check each proposed change for correctness before timing it.

{% assign slides = '/assets/pdf/towards-efficient-code-generation.pdf' | relative_url %}
[Open the slides]({{ slides }}) (PDF, 13 pages) · <a href="{{ slides }}" download>Download PDF</a>

<iframe class="d-none d-md-block" src="{{ slides }}#view=FitH&amp;pagemode=none" title="Towards Efficient Code Generation — From Evaluation to Optimization at Scale" width="100%" height="620" loading="lazy" style="border: 1px solid var(--global-divider-color); border-radius: 8px;"></iframe>
