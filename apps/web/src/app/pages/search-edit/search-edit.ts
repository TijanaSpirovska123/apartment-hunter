import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal, type OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormArray,
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
  type AbstractControl,
  type ValidationErrors,
  type ValidatorFn,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  AREA_TOWNS,
  CHECK_INTERVAL_OPTIONS,
  isPortalSearchUrl,
  PORTAL_OPTIONS,
  SearchesService,
  type CheckInterval,
  type Portal,
  type Search,
  type SearchInput,
} from '../../core/searches.service';

const ZIP = /^\d{5}$/;
const KNOWN_ZIPS = new Set(AREA_TOWNS.flatMap((t) => t.zips));

/** "79098, 79100 79102" → ['79098', '79100', '79102'] */
export function parseZips(text: string): string[] {
  return text.split(/[\s,;]+/).filter(Boolean);
}

/**
 * The postcodes after the town selection changed: every chosen town's postcodes, plus any postcode the
 * owner typed that belongs to none of the listed towns (kept, so manual additions survive).
 */
export function zipsForTowns(towns: readonly string[], current: readonly string[]): string[] {
  const fromTowns = AREA_TOWNS.filter((t) => towns.includes(t.name)).flatMap((t) => t.zips);
  const manual = current.filter((z) => !KNOWN_ZIPS.has(z));
  return [...new Set([...fromTowns, ...manual])].sort();
}

const zipsValidator: ValidatorFn = (c) => {
  const bad = parseZips(c.value ?? '').filter((z) => !ZIP.test(z));
  return bad.length ? { zips: bad.join(', ') } : null;
};

const portalUrlValidator =
  (portal: Portal): ValidatorFn =>
  (c) => {
    const v = (c.value ?? '').trim();
    return v === '' || isPortalSearchUrl(portal, v) ? null : { portalUrl: true };
  };

/** Each "from" must not be above its "to". */
const rangesValidator: ValidatorFn = (group: AbstractControl): ValidationErrors | null => {
  const v = group.value as Record<string, number | null>;
  const bad = (
    [
      ['minRooms', 'maxRooms'],
      ['minM2', 'maxM2'],
      ['minRentEur', 'maxRentEur'],
    ] as const
  )
    .filter(([lo, hi]) => v[lo] != null && v[hi] != null && v[lo]! > v[hi]!)
    .map(([, hi]) => hi);
  return bad.length ? { ranges: bad } : null;
};

/** Create (`/searches/new`) or edit (`/searches/:id`) a saved search (F1.4). */
@Component({
  selector: 'app-search-edit',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatCheckboxModule,
    MatSlideToggleModule,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
  ],
  templateUrl: './search-edit.html',
  styleUrl: './search-edit.scss',
})
export class SearchEditPage implements OnInit {
  private readonly api = inject(SearchesService);
  private readonly snack = inject(MatSnackBar);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly towns = AREA_TOWNS;
  protected readonly portalOptions = PORTAL_OPTIONS;
  protected readonly intervals = CHECK_INTERVAL_OPTIONS;
  protected readonly id = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);

  protected readonly form = this.fb.group(
    {
      name: ['', [Validators.required, Validators.maxLength(120)]],
      active: [true],
      minRooms: this.fb.control<number | null>(null, [Validators.min(1), Validators.max(20)]),
      maxRooms: this.fb.control<number | null>(null, [Validators.min(1), Validators.max(20)]),
      minM2: this.fb.control<number | null>(null, [Validators.min(1), Validators.max(1000)]),
      maxM2: this.fb.control<number | null>(null, [Validators.min(1), Validators.max(1000)]),
      minRentEur: this.fb.control<number | null>(null, [Validators.min(0), Validators.max(20000)]),
      maxRentEur: this.fb.control<number | null>(null, [Validators.min(0), Validators.max(20000)]),
      areaPlaces: this.fb.control<string[]>([]),
      areaZips: ['', [zipsValidator]],
      description: ['', [Validators.maxLength(4000)]],
      portals: this.fb.control<Portal[]>([], [Validators.required]),
      checkInterval: this.fb.control<CheckInterval>('4min'),
      autoApply: [false],
      minScore: [70, [Validators.required, Validators.min(0), Validators.max(100)]],
    },
    { validators: [rangesValidator] },
  );

  /** One list of URL fields per portal; only the selected portals are shown and saved. */
  protected readonly urls = Object.fromEntries(
    PORTAL_OPTIONS.map((p) => [p.value, new FormArray<FormControl<string>>([])]),
  ) as Record<Portal, FormArray<FormControl<string>>>;

  async ngOnInit(): Promise<void> {
    this.form.controls.areaPlaces.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((towns) => {
        const zips = zipsForTowns(towns, parseZips(this.form.controls.areaZips.value));
        this.form.controls.areaZips.setValue(zips.join(', '));
      });

    const id = this.route.snapshot.paramMap.get('id');
    if (!id) return;
    this.id.set(id);
    this.loading.set(true);
    try {
      this.fill(await this.api.get(id));
    } catch {
      this.toast('Could not load the search.');
      await this.router.navigate(['/searches']);
    } finally {
      this.loading.set(false);
    }
  }

  protected selected(portal: Portal): boolean {
    return this.form.controls.portals.value.includes(portal);
  }

  protected togglePortal(portal: Portal, on: boolean): void {
    const current = this.form.controls.portals.value.filter((p) => p !== portal);
    this.form.controls.portals.setValue(on ? [...current, portal] : current);
    this.form.controls.portals.markAsTouched();
    if (on && this.urls[portal].length === 0) this.addUrl(portal);
  }

  protected addUrl(portal: Portal, value = ''): void {
    this.urls[portal].push(this.fb.control(value, [Validators.maxLength(2000), portalUrlValidator(portal)]));
  }

  protected removeUrl(portal: Portal, index: number): void {
    this.urls[portal].removeAt(index);
  }

  protected invalid(): boolean {
    return this.form.invalid || this.form.controls.portals.value.some((p) => this.urls[p]?.invalid);
  }

  protected rangeError(field: 'maxRooms' | 'maxM2' | 'maxRentEur'): boolean {
    return (this.form.errors?.['ranges'] as string[] | undefined)?.includes(field) ?? false;
  }

  async save(): Promise<void> {
    if (this.invalid() || this.busy()) {
      this.form.markAllAsTouched();
      return;
    }
    const input = this.toInput();
    this.busy.set(true);
    try {
      const id = this.id();
      const saved = id ? await this.api.update(id, input) : await this.api.create(input);
      this.toast(`${saved.name} saved.`);
      await this.router.navigate(['/searches']);
    } catch (error) {
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      this.toast(status === 400 ? 'The server rejected some fields. Check them and try again.' : 'Could not save.');
    } finally {
      this.busy.set(false);
    }
  }

  private toInput(): SearchInput {
    const v = this.form.getRawValue();
    const portalSearchUrls: SearchInput['portalSearchUrls'] = {};
    for (const portal of v.portals) {
      const list = (this.urls[portal]?.getRawValue() ?? []).map((u) => u.trim()).filter(Boolean);
      if (list.length) portalSearchUrls[portal] = [...new Set(list)];
    }
    return {
      name: v.name.trim(),
      active: v.active,
      minRooms: v.minRooms ?? null,
      maxRooms: v.maxRooms ?? null,
      minM2: v.minM2 ?? null,
      maxM2: v.maxM2 ?? null,
      minRentEur: v.minRentEur ?? null,
      maxRentEur: v.maxRentEur ?? null,
      areaPlaces: v.areaPlaces,
      areaZips: [...new Set(parseZips(v.areaZips))].sort(),
      description: v.description.trim() || null,
      portals: v.portals,
      portalSearchUrls,
      checkInterval: v.checkInterval,
      autoApply: v.autoApply,
      minScore: v.minScore,
    };
  }

  private fill(search: Search): void {
    this.form.reset(
      {
        name: search.name,
        active: search.active,
        minRooms: search.minRooms,
        maxRooms: search.maxRooms,
        minM2: search.minM2,
        maxM2: search.maxM2,
        minRentEur: search.minRentEur,
        maxRentEur: search.maxRentEur,
        areaPlaces: search.areaPlaces,
        areaZips: search.areaZips.join(', '),
        description: search.description ?? '',
        portals: search.portals,
        checkInterval: search.checkInterval,
        autoApply: search.autoApply,
        minScore: search.minScore,
      },
      // The stored postcodes win over the ones the town list would fill in.
      { emitEvent: false },
    );
    for (const portal of Object.keys(this.urls) as Portal[]) {
      this.urls[portal].clear();
      for (const url of search.portalSearchUrls[portal] ?? []) this.addUrl(portal, url);
    }
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
