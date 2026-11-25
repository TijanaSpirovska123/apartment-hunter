import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal, type OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { debounceTime, merge } from 'rxjs';
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
  type AbstractControl,
  type ValidationErrors,
  type ValidatorFn,
} from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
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
  CHECK_INTERVAL_OPTIONS,
  PORTAL_OPTIONS,
  SearchesService,
  SEARCH_RADII_KM,
  type CheckInterval,
  type NearbyTown,
  type Place,
  type Portal,
  type Search,
  type SearchInput,
  type SearchPlace,
  type SourcesPreview,
} from '../../core/searches.service';

/** "wg-gesucht.de/wohnungen-in-Leipzig.77.2.1.0.html" */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, '')}${u.pathname}`;
  } catch {
    return url;
  }
}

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
    MatAutocompleteModule,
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

  protected readonly radii = SEARCH_RADII_KM;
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
      /** F1.7: picked from the place suggestions; required, the portals are searched around it. */
      place: this.fb.control<SearchPlace | null>(null, [Validators.required]),
      radiusKm: this.fb.control<number>(20),
      /** Optional, picked from the towns and postcodes inside the radius. */
      areaPlaces: this.fb.control<string[]>([]),
      areaZips: this.fb.control<string[]>([]),
      description: ['', [Validators.maxLength(4000)]],
      portals: this.fb.control<Portal[]>([], [Validators.required]),
      checkInterval: this.fb.control<CheckInterval>('4min'),
      autoApply: [false],
      minScore: [70, [Validators.required, Validators.min(0), Validators.max(100)]],
    },
    { validators: [rangesValidator] },
  );

  /** F1.7: what the place field shows; typing clears the picked place until a suggestion is chosen. */
  protected readonly placeQuery = new FormControl<string | Place>('', { nonNullable: true });
  protected readonly placeOptions = signal<Place[]>([]);
  /** F1.7: the pages the search would read, for the portal list. */
  protected readonly preview = signal<SourcesPreview | null>(null);
  protected readonly placeLabel = (p: string | Place | null): string => (typeof p === 'string' ? p : p ? p.label : '');
  /** Towns inside the radius, nearest first (empty until a place is picked). */
  protected readonly nearby = signal<NearbyTown[]>([]);
  private readonly chosenTowns = signal<string[]>([]);
  private readonly chosenZips = signal<string[]>([]);

  /** Towns to choose from; a town chosen earlier but now outside the radius stays listed so it can be removed. */
  protected readonly townOptions = computed(() => {
    const list = this.nearby().map((t) => ({ name: t.name, km: t.km as number | null }));
    const missing = this.chosenTowns().filter((n) => !list.some((t) => t.name === n));
    return [...list, ...missing.map((name) => ({ name, km: null }))];
  });

  /** Postcodes to choose from: those of the chosen towns, or of every town inside the radius. */
  protected readonly zipOptions = computed(() => {
    const towns = this.chosenTowns();
    const from = towns.length ? this.nearby().filter((t) => towns.includes(t.name)) : this.nearby();
    const list = from.flatMap((t) => t.zips.map((zip) => ({ zip, town: t.name as string | null })));
    const missing = this.chosenZips().filter((z) => !list.some((o) => o.zip === z));
    return [...list, ...missing.map((zip) => ({ zip, town: null }))].sort((x, y) => x.zip.localeCompare(y.zip));
  });

  async ngOnInit(): Promise<void> {
    this.placeQuery.valueChanges
      .pipe(debounceTime(200), takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => {
        if (typeof value !== 'string') return;
        const picked = this.form.controls.place.value;
        if (picked && value !== `${picked.zip} ${picked.name}`) this.form.controls.place.setValue(null);
        if (value.trim().length < 2) return this.placeOptions.set([]);
        this.api.places(value.trim()).then((list) => this.placeOptions.set(list), () => this.placeOptions.set([]));
      });
    merge(this.form.controls.place.valueChanges, this.form.controls.radiusKm.valueChanges, this.form.controls.portals.valueChanges)
      .pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => void this.refreshPreview());
    merge(this.form.controls.place.valueChanges, this.form.controls.radiusKm.valueChanges)
      .pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => void this.refreshNearby());
    this.form.controls.areaPlaces.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((towns) => {
      this.chosenTowns.set(towns);
      // Postcodes of towns no longer chosen go too.
      if (towns.length === 0) return;
      const allowed = new Set(this.nearby().filter((t) => towns.includes(t.name)).flatMap((t) => t.zips));
      const zips = this.form.controls.areaZips.value;
      const kept = zips.filter((z) => allowed.has(z));
      if (kept.length !== zips.length) this.form.controls.areaZips.setValue(kept);
    });
    this.form.controls.areaZips.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((zips) => this.chosenZips.set(zips));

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
  }

  protected invalid(): boolean {
    return this.form.invalid;
  }

  protected pickPlace(p: Place): void {
    this.form.controls.place.setValue({ zip: p.zip, name: p.name, lat: p.lat, lng: p.lng });
    this.form.controls.place.markAsTouched();
  }

  /** The pages read on one portal, or null while there is no preview. */
  protected sourcesFor(portal: Portal): SourcesPreview['sources'] | null {
    const preview = this.preview();
    return preview ? preview.sources.filter((s) => s.portal === portal) : null;
  }

  protected pending(portal: Portal): boolean {
    return this.preview()?.pending.includes(portal) ?? false;
  }

  protected readonly shortUrl = shortUrl;

  private async refreshNearby(): Promise<void> {
    const { place, radiusKm } = this.form.getRawValue();
    if (!place) return this.nearby.set([]);
    try {
      this.nearby.set(await this.api.nearbyTowns(place, radiusKm));
    } catch {
      this.nearby.set([]);
    }
  }

  private async refreshPreview(): Promise<void> {
    const { place, radiusKm, portals } = this.form.getRawValue();
    if (!place) return this.preview.set(null);
    try {
      this.preview.set(await this.api.previewSources(portals, place, radiusKm));
    } catch {
      this.preview.set(null);
    }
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
      areaZips: [...new Set(v.areaZips)].sort(),
      description: v.description.trim() || null,
      portals: v.portals,
      place: v.place,
      radiusKm: v.place ? v.radiusKm : null,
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
        place: search.place,
        radiusKm: search.radiusKm ?? 20,
        areaPlaces: search.areaPlaces,
        areaZips: search.areaZips,
        description: search.description ?? '',
        portals: search.portals,
        checkInterval: search.checkInterval,
        autoApply: search.autoApply,
        minScore: search.minScore,
      },
      { emitEvent: false },
    );
    this.placeQuery.setValue(search.place ? `${search.place.zip} ${search.place.name}` : '', { emitEvent: false });
    this.chosenTowns.set(search.areaPlaces);
    this.chosenZips.set(search.areaZips);
    void this.refreshPreview();
    void this.refreshNearby();
  }

  private toast(message: string): void {
    this.snack.open(message, 'OK', { duration: 4000 });
  }
}
