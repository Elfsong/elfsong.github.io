---
layout: page
title: Food
description: Gastronomic Delight
img: assets/img/food.jpg
importance: 3
category: fun
_styles: >
  .post-header {
    display: none;
  }
  .food-hero figure {
    margin: 0;
  }
  .food-hero img {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 21 / 9;
    object-fit: cover;
    object-position: 50% 45%;
    border-radius: 14px;
  }
  .food-motto {
    margin: clamp(0.625rem, 1.25vw, 0.875rem) 0;
    font-size: 0.875rem;
    letter-spacing: 0.1em;
    text-align: center;
    text-wrap: balance;
    color: color-mix(in srgb, var(--global-text-color-light) 80%, var(--global-text-color));
  }
  @media (max-width: 576px) {
    .food-hero img {
      aspect-ratio: 4 / 3;
    }
  }
---

<div class="food-hero">
  {% include figure.liquid loading="eager" path="assets/img/food.jpg" sizes="(min-width: 1000px) 970px, 95vw" alt="A table of lamb dishes, skewers and spiced flatbread" %}
</div>

<p class="food-motto" lang="zh-Hans">「附近」的半径，取决于这一口有多香。</p>

{% include food-nearby.liquid embedded=true %}
